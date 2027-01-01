import { DatabaseSync } from "node:sqlite";
import { chmodSync, lstatSync, mkdirSync, openSync, closeSync } from "node:fs";
import { dirname } from "node:path";

export class RealtimeEventStoreError extends Error {
  constructor(message, code = "REALTIME_EVENT_STORE_ERROR") {
    super(message); this.name = "RealtimeEventStoreError"; this.code = code;
  }
}

export class SQLiteRealtimeEventStore {
  constructor(databasePathOrOptions, maybeOptions = {}) {
    const options = typeof databasePathOrOptions === "string"
      ? { ...maybeOptions, databasePath: databasePathOrOptions }
      : (databasePathOrOptions ?? {});
    const { database, databasePath, retentionLimit = 100000, maxPayloadBytes = 64 * 1024 } = options;
    if (!Number.isSafeInteger(retentionLimit) || retentionLimit < 100 || retentionLimit > 1000000) {
      throw new TypeError("Realtime event retention limit must be between 100 and 1000000.");
    }
    if (!Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1 || maxPayloadBytes > 1024 * 1024) {
      throw new TypeError("Realtime event payload limit must be between 1 and 1048576 bytes.");
    }
    if (database && typeof database.prepare !== "function") throw new TypeError("A synchronous SQLite database is required.");
    if (!database && (typeof databasePath !== "string" || !databasePath.trim())) {
      throw new TypeError("A persistent realtime event database path is required.");
    }
    if (!database) {
      mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
      try {
        const details = lstatSync(databasePath);
        if (details.isSymbolicLink() || !details.isFile()) {
          throw new TypeError("Realtime event database path must be a regular file.");
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const descriptor = openSync(databasePath, "wx", 0o600);
        closeSync(descriptor);
      }
      this.database = new DatabaseSync(databasePath);
      chmodSync(databasePath, 0o600);
    } else {
      this.database = database;
    }
    this.ownsDatabase = !database;
    this.retentionLimit = retentionLimit;
    this.maxPayloadBytes = maxPayloadBytes;
    this.closed = false;
    this.database.exec("PRAGMA busy_timeout = 5000;");
    this.database.exec("PRAGMA journal_mode = WAL;");
    this.database.exec("PRAGMA synchronous = FULL;");
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS realtime_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        project_id TEXT NOT NULL,
        topic TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS realtime_events_project_topic_sequence
        ON realtime_events(project_id, topic, sequence);
    `);
    this.insert = this.database.prepare(`
      INSERT INTO realtime_events
        (event_id, project_id, topic, event_type, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.prune = this.database.prepare(`
      DELETE FROM realtime_events
      WHERE sequence <= (SELECT COALESCE(MAX(sequence), 0) - ? FROM realtime_events)
    `);
    this.findCursor = this.database.prepare(`
      SELECT sequence FROM realtime_events
      WHERE event_id = ? AND project_id = ? AND topic = ?
    `);
    this.readAfter = this.database.prepare(`
      SELECT event_id, project_id, topic, event_type, payload_json, created_at
      FROM realtime_events
      WHERE project_id = ? AND topic = ? AND sequence > ?
      ORDER BY sequence ASC LIMIT ?
    `);
    this.count = this.database.prepare("SELECT COUNT(*) AS count FROM realtime_events");
  }

  assertOpen() {
    if (this.closed) throw new RealtimeEventStoreError("Realtime event store is closed.", "STORE_CLOSED");
  }

  append(event) {
    this.assertOpen();
    if (!event || typeof event.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(event.id) ||
        typeof event.projectId !== "string" || !event.projectId.trim() || event.projectId.length > 128 ||
        typeof event.topic !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(event.topic) ||
        typeof event.type !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(event.type) ||
        !Number.isSafeInteger(event.createdAt) || event.createdAt < 0) {
      throw new RealtimeEventStoreError("Realtime event is invalid.", "INVALID_EVENT");
    }
    let payload;
    try { payload = JSON.stringify(event.payload === undefined ? null : event.payload); }
    catch { throw new RealtimeEventStoreError("Realtime event payload is not serializable.", "INVALID_EVENT"); }
    if (typeof payload !== "string") throw new RealtimeEventStoreError("Realtime event payload is invalid.", "INVALID_EVENT");
    if (Buffer.byteLength(payload, "utf8") > this.maxPayloadBytes) {
      throw new RealtimeEventStoreError("Realtime event payload exceeds the configured limit.", "EVENT_TOO_LARGE");
    }
    this.database.exec("BEGIN IMMEDIATE;");
    try {
      this.insert.run(event.id, event.projectId, event.topic, event.type, payload, event.createdAt);
      this.prune.run(this.retentionLimit);
      this.database.exec("COMMIT;");
    } catch (error) {
      try { this.database.exec("ROLLBACK;"); } catch {}
      if (String(error?.code ?? "").includes("CONSTRAINT")) {
        throw new RealtimeEventStoreError("Realtime event identifier already exists.", "DUPLICATE_EVENT");
      }
      throw error;
    }
    return true;
  }

  listAfter({ projectId, topic, afterEventId = null, limit = 500 } = {}) {
    this.assertOpen();
    if (typeof projectId !== "string" || !projectId.trim() ||
        typeof topic !== "string" || !topic.trim() ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new RealtimeEventStoreError("Realtime replay query is invalid.", "INVALID_REPLAY_QUERY");
    }
    let sequence = 0;
    if (afterEventId !== null) {
      const cursor = this.findCursor.get(afterEventId, projectId, topic);
      if (!cursor) throw new RealtimeEventStoreError("Realtime replay cursor is unavailable.", "REPLAY_CURSOR_NOT_FOUND");
      sequence = cursor.sequence;
    }
    return this.readAfter.all(projectId, topic, sequence, limit).map(row => ({
      id: row.event_id, projectId: row.project_id, topic: row.topic,
      type: row.event_type, payload: JSON.parse(row.payload_json), createdAt: row.created_at
    }));
  }

  getStats() {
    this.assertOpen();
    return Object.freeze({ closed: this.closed, retainedEvents: this.count.get().count, retentionLimit: this.retentionLimit });
  }

  close() {
    if (this.closed) return false;
    this.closed = true;
    if (this.ownsDatabase) this.database.close();
    return true;
  }
}
