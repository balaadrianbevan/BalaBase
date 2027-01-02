/*
 * BALABASE POSTGRESQL SHARED REALTIME EVENT STORE
 * Durable cross-instance event history and bounded LISTEN/NOTIFY fan-out.
 * Uses an injected pool and never owns or closes that shared pool.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";

const SCHEMA = '"balabase_realtime"';
const CHANNEL = "balabase_realtime_events";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class PostgresRealtimeEventStoreError extends Error {
  constructor(message, code = "POSTGRES_REALTIME_STORE_ERROR") {
    super(message);
    this.name = "PostgresRealtimeEventStoreError";
    this.code = code;
  }
}

function validateEvent(event, maxPayloadBytes) {
  if (!event || typeof event.id !== "string" || !UUID.test(event.id) ||
      typeof event.projectId !== "string" || !event.projectId.trim() || event.projectId.length > 128 ||
      typeof event.topic !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(event.topic) ||
      typeof event.type !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(event.type) ||
      !Number.isSafeInteger(event.createdAt) || event.createdAt < 0) {
    throw new PostgresRealtimeEventStoreError("Realtime event is invalid.", "INVALID_EVENT");
  }
  let payload;
  try { payload = JSON.stringify(event.payload === undefined ? null : event.payload); }
  catch { throw new PostgresRealtimeEventStoreError("Realtime event payload is not serializable.", "INVALID_EVENT"); }
  if (typeof payload !== "string" || Buffer.byteLength(payload, "utf8") > maxPayloadBytes) {
    throw new PostgresRealtimeEventStoreError("Realtime event payload exceeds the configured limit.", "EVENT_TOO_LARGE");
  }
  return payload;
}

function mapRow(row) {
  let payload = row.payload_json;
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); }
    catch { throw new PostgresRealtimeEventStoreError("Stored realtime payload is corrupted.", "CORRUPT_EVENT"); }
  }
  const createdAt = Number(row.created_at);
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new PostgresRealtimeEventStoreError("Stored realtime timestamp is invalid.", "CORRUPT_EVENT");
  }
  return Object.freeze({
    sequence: Number(row.sequence),
    id: row.event_id,
    projectId: row.project_id,
    topic: row.topic,
    type: row.event_type,
    payload,
    createdAt
  });
}

export class PostgresRealtimeEventStore {
  constructor({ pool, retentionLimit = 100000, maxPayloadBytes = 64 * 1024, instanceId = randomUUID(),
    reconnectDelayMs = 500, reconnectMaxDelayMs = 30000 } = {}) {
    if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
      throw new TypeError("A shared PostgreSQL pool is required.");
    }
    if (!Number.isSafeInteger(retentionLimit) || retentionLimit < 100 || retentionLimit > 1000000 ||
        !Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1 || maxPayloadBytes > 1024 * 1024 ||
        typeof instanceId !== "string" || !UUID.test(instanceId) ||
        !Number.isSafeInteger(reconnectDelayMs) || reconnectDelayMs < 1 || reconnectDelayMs > 60000 ||
        !Number.isSafeInteger(reconnectMaxDelayMs) || reconnectMaxDelayMs < reconnectDelayMs || reconnectMaxDelayMs > 300000) {
      throw new TypeError("PostgreSQL realtime store limits or instance identity are invalid.");
    }
    this.pool = pool;
    this.retentionLimit = retentionLimit;
    this.maxPayloadBytes = maxPayloadBytes;
    this.instanceId = instanceId;
    this.reconnectDelayMs = reconnectDelayMs;
    this.reconnectMaxDelayMs = reconnectMaxDelayMs;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.connecting = null;
    this.listenerClient = null;
    this.listenerConnected = false;
    this.listener = null;
    this.schemaReady = null;
    this.closed = false;
    this.receivedNotifications = 0;
    this.failedNotifications = 0;
    this.lastSequence = null;
    this.deliveryChain = Promise.resolve();
  }

  enqueueDelivery(task) {
    this.deliveryChain = this.deliveryChain.then(task).catch(() => { this.failedNotifications++; });
    return this.deliveryChain;
  }

  async latestSequence() {
    const result = await this.pool.query(`SELECT COALESCE(MAX(sequence), 0) AS sequence FROM ${SCHEMA}."realtime_events"`);
    const sequence = Number(result.rows?.[0]?.sequence ?? 0);
    if (!Number.isSafeInteger(sequence) || sequence < 0) {
      throw new PostgresRealtimeEventStoreError("Realtime sequence watermark is invalid.", "INVALID_SEQUENCE");
    }
    return sequence;
  }

  async deliverThrough(targetSequence) {
    if (!Number.isSafeInteger(targetSequence) || targetSequence < 0) {
      throw new PostgresRealtimeEventStoreError("Realtime sequence watermark is invalid.", "INVALID_SEQUENCE");
    }
    if (this.lastSequence === null) this.lastSequence = 0;
    while (this.lastSequence < targetSequence) {
      const result = await this.pool.query(
        `SELECT sequence, event_id, project_id, topic, event_type, payload_json, created_at
          FROM ${SCHEMA}."realtime_events"
          WHERE sequence > $1 AND sequence <= $2
          ORDER BY sequence ASC LIMIT $3`,
        [this.lastSequence, targetSequence, 1000]
      );
      const rows = result.rows || [];
      if (rows.length === 0) {
        // Retention may prune history while this listener is offline.
        this.lastSequence = targetSequence;
        break;
      }
      for (const row of rows) {
        const sequence = Number(row.sequence);
        if (!Number.isSafeInteger(sequence) || sequence <= this.lastSequence) {
          throw new PostgresRealtimeEventStoreError("Stored realtime sequence is invalid.", "CORRUPT_EVENT");
        }
        const event = mapRow(row);
        validateEvent(event, this.maxPayloadBytes);
        await this.listener?.(event);
        this.lastSequence = sequence;
      }
    }
  }

  async catchUp() {
    await this.deliverThrough(await this.latestSequence());
  }

  async ensureReady() {
    if (this.closed) throw new PostgresRealtimeEventStoreError("Realtime store is closed.", "STORE_CLOSED");
    if (!this.schemaReady) {
      this.schemaReady = (async () => {
        await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS ${SCHEMA}."realtime_events" (
            sequence BIGSERIAL PRIMARY KEY,
            event_id UUID NOT NULL UNIQUE,
            project_id TEXT NOT NULL,
            topic TEXT NOT NULL,
            event_type TEXT NOT NULL,
            payload_json JSONB NOT NULL,
            created_at BIGINT NOT NULL,
            CONSTRAINT uq_realtime_event_scope UNIQUE(event_id, project_id, topic)
          )
        `);
        await this.pool.query(`CREATE INDEX IF NOT EXISTS "realtime_events_scope_sequence_idx"
          ON ${SCHEMA}."realtime_events"(project_id, topic, sequence)`);
      })().catch(error => {
        this.schemaReady = null;
        throw error;
      });
    }
    return this.schemaReady;
  }

  async start(onEvent) {
    if (typeof onEvent !== "function") throw new TypeError("A shared realtime event listener is required.");
    await this.ensureReady();
    if (this.listenerClient) return false;
    this.listener = onEvent;
    return this.connectListener();
  }

  async connectListener() {
    if (this.closed) throw new PostgresRealtimeEventStoreError("Realtime store is closed.", "STORE_CLOSED");
    if (this.listenerClient) return false;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const client = await this.pool.connect();
      if (this.lastSequence === null) {
        // Establish a baseline before LISTEN; catch-up after LISTEN closes the race.
        this.lastSequence = await this.latestSequence();
      }
      if (this.closed) {
        client.release?.();
        return false;
      }
      const disconnected = () => {
        if (this.listenerClient !== client) return;
        this.listenerClient = null;
        this.listenerConnected = false;
        this.scheduleReconnect();
      };
      client.on("notification", notification => {
        if (notification?.channel !== CHANNEL || typeof notification.payload !== "string") return;
        let envelope;
        try { envelope = JSON.parse(notification.payload); }
        catch { this.failedNotifications++; return; }
        if (!envelope || envelope.originId === this.instanceId ||
            typeof envelope.eventId !== "string" || !UUID.test(envelope.eventId)) return;
        this.receivedNotifications++;
        this.enqueueDelivery(async () => {
          // Resolve notification IDs through the durable sequence so ordered
          // catch-up also covers events missed between delivered notifications.
          const result = await this.pool.query(
            `SELECT sequence FROM ${SCHEMA}."realtime_events" WHERE event_id = $1`,
            [envelope.eventId]
          );
          const sequence = Number(result.rows?.[0]?.sequence);
          if (Number.isSafeInteger(sequence) && sequence > 0) await this.deliverThrough(sequence);
        });
      });
      client.on("error", disconnected);
      client.on("end", disconnected);
      try {
        await client.query(`LISTEN ${CHANNEL}`);
        if (this.closed) {
          try { await client.query(`UNLISTEN ${CHANNEL}`); }
          finally { client.release?.(); }
          return false;
        }
        this.listenerClient = client;
        this.listenerConnected = true;
        this.reconnectAttempt = 0;
        this.enqueueDelivery(() => this.catchUp());
        return true;
      } catch (error) {
        client.release?.();
        throw error;
      }
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  scheduleReconnect() {
    if (this.closed || this.reconnectTimer || !this.listener) return false;
    const exponent = Math.min(this.reconnectAttempt, 16);
    const delay = Math.min(this.reconnectMaxDelayMs, this.reconnectDelayMs * (2 ** exponent));
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        await this.connectListener();
      } catch {
        this.scheduleReconnect();
      }
    }, delay);
    this.reconnectTimer.unref?.();
    return true;
  }

  async publish(event) {
    const payload = validateEvent(event, this.maxPayloadBytes);
    await this.ensureReady();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`INSERT INTO ${SCHEMA}."realtime_events"
        (event_id, project_id, topic, event_type, payload_json, created_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [event.id, event.projectId, event.topic, event.type, payload, event.createdAt]);
      await client.query(`DELETE FROM ${SCHEMA}."realtime_events"
        WHERE sequence < COALESCE((SELECT sequence FROM ${SCHEMA}."realtime_events"
          ORDER BY sequence DESC OFFSET $1 LIMIT 1), 0)`, [this.retentionLimit - 1]);
      await client.query("SELECT pg_notify($1, $2)", [CHANNEL, JSON.stringify({
        originId: this.instanceId,
        eventId: event.id
      })]);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      if (error?.code === "23505") {
        throw new PostgresRealtimeEventStoreError("Realtime event identifier already exists.", "DUPLICATE_EVENT");
      }
      throw error;
    } finally {
      client.release?.();
    }
  }

  async listAfter({ projectId, topic, afterEventId = null, limit = 500 } = {}) {
    await this.ensureReady();
    if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128 ||
        typeof topic !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(topic) ||
        (afterEventId !== null && (typeof afterEventId !== "string" || !UUID.test(afterEventId))) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new PostgresRealtimeEventStoreError("Realtime replay query is invalid.", "INVALID_REPLAY_QUERY");
    }
    let sequence = 0;
    if (afterEventId !== null) {
      const cursor = await this.pool.query(`SELECT sequence FROM ${SCHEMA}."realtime_events"
        WHERE event_id = $1 AND project_id = $2 AND topic = $3`, [afterEventId, projectId, topic]);
      if (!cursor.rows?.[0]) {
        throw new PostgresRealtimeEventStoreError("Realtime replay cursor is unavailable.", "REPLAY_CURSOR_NOT_FOUND");
      }
      sequence = Number(cursor.rows[0].sequence);
    }
    const result = await this.pool.query(`SELECT event_id, project_id, topic, event_type, payload_json, created_at
      FROM ${SCHEMA}."realtime_events"
      WHERE project_id = $1 AND topic = $2 AND sequence > $3
      ORDER BY sequence ASC LIMIT $4`, [projectId, topic, sequence, limit]);
    return (result.rows || []).map(mapRow);
  }

  getStats() {
    return Object.freeze({
      shared: true,
      closed: this.closed,
      listening: this.listenerConnected,
      retentionLimit: this.retentionLimit,
      receivedNotifications: this.receivedNotifications,
      failedNotifications: this.failedNotifications,
      reconnectAttempts: this.reconnectAttempt,
      reconnectScheduled: Boolean(this.reconnectTimer)
    });
  }

  async close() {
    if (this.closed) return false;
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const client = this.listenerClient;
    this.listenerClient = null;
    this.listenerConnected = false;
    this.listener = null;
    if (client) {
      try { await client.query(`UNLISTEN ${CHANNEL}`); }
      finally { client.release?.(); }
    }
    return true;
  }
}
