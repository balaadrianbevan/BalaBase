/*
 * BALABASE PERSISTENT AI TOOL AUDIT STORE
 * Records minimal tool lifecycle metadata; never stores prompts, credentials or tool inputs.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

export class AiToolAuditStore {
  constructor(databasePath = "./data/balabase-ai-tool-audit.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) throw new TypeError("A valid AI tool audit database path is required.");
    mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(databasePath);
    try { chmodSync(databasePath, 0o600); } catch {}
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS ai_tool_audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event TEXT NOT NULL CHECK(event IN ('started','succeeded','failed')),
        tool TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        risk TEXT NOT NULL CHECK(risk IN ('read','write','destructive')),
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_tool_audit_project_time
        ON ai_tool_audit_events(project_id, created_at DESC);
    `);
    this.insert = this.db.prepare(`INSERT INTO ai_tool_audit_events(event,tool,user_id,project_id,risk,created_at) VALUES(?,?,?,?,?,?)`);
    this.readRecent = this.db.prepare(`SELECT id,event,tool,user_id,project_id,risk,created_at FROM ai_tool_audit_events WHERE project_id=? ORDER BY id DESC LIMIT ?`);
  }

  record({ event, tool, userId, projectId, risk } = {}) {
    if (!["started","succeeded","failed"].includes(event) ||
        typeof tool !== "string" || !/^[a-z][a-z0-9._-]{0,79}$/.test(tool) ||
        typeof userId !== "string" || !userId.trim() ||
        typeof projectId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(projectId) ||
        !["read","write","destructive"].includes(risk)) {
      throw new TypeError("Invalid AI tool audit event.");
    }
    this.insert.run(event, tool, userId, projectId, risk, Date.now());
    return true;
  }

  listRecent(projectId, limit = 50) {
    if (typeof projectId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(projectId) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid AI tool audit query.");
    return this.readRecent.all(projectId, limit).map(row => Object.freeze({ ...row }));
  }

  close() { this.db.close(); }
}
