/*
 * BALABASE SQLITE API KEY STORE
 * Project-scoped credentials; only token hashes are persisted.
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

export class ApiKeyStoreError extends Error {
  constructor(message, code = "API_KEY_STORE_ERROR") {
    super(message);
    this.name = "ApiKeyStoreError";
    this.code = code;
  }
}

export class SQLiteApiKeyStore {
  constructor(databasePath) {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new ApiKeyStoreError("A database path is required.", "INVALID_DATABASE_PATH");
    }
    mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(databasePath);
    try { chmodSync(databasePath, 0o600); } catch {}
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA wal_autocheckpoint = 1000;
      CREATE TABLE IF NOT EXISTS project_api_keys (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        token_prefix TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL,
        scopes_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        revoked_at INTEGER,
        last_used_at INTEGER,
        FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_project_api_keys_project
        ON project_api_keys(project_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS project_api_key_usage (
        id TEXT PRIMARY KEY,
        key_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        method TEXT NOT NULL,
        route TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY(key_id) REFERENCES project_api_keys(id) ON DELETE CASCADE,
        FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_project_api_key_usage_project_time
        ON project_api_key_usage(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_project_api_key_usage_project_key_time
        ON project_api_key_usage(project_id, key_id, created_at DESC);
    `);
    this.insert = this.db.prepare(`
      INSERT INTO project_api_keys
      (id, project_id, name, token_prefix, token_hash, scopes_json, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.byPrefix = this.db.prepare("SELECT * FROM project_api_keys WHERE token_prefix = ?");
    this.byId = this.db.prepare("SELECT * FROM project_api_keys WHERE id = ? AND project_id = ?");
    this.list = this.db.prepare(`
      SELECT id, project_id, name, token_prefix, scopes_json, created_at, expires_at, revoked_at, last_used_at
      FROM project_api_keys WHERE project_id = ? ORDER BY created_at DESC
    `);
    this.mark = this.db.prepare("UPDATE project_api_keys SET last_used_at = ? WHERE id = ? AND revoked_at IS NULL");
    this.revokeStatement = this.db.prepare("UPDATE project_api_keys SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL");
    this.insertUsage = this.db.prepare(`
      INSERT INTO project_api_key_usage (id, key_id, project_id, method, route, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.usageSummary = this.db.prepare(`
      SELECT date(created_at / 1000, 'unixepoch') AS day,
             method, route, COUNT(*) AS request_count
      FROM project_api_key_usage
      WHERE project_id = ? AND key_id = ? AND created_at >= ?
      GROUP BY day, method, route
      ORDER BY day DESC, method ASC, route ASC
      LIMIT ?
    `);
    this.pruneUsage = this.db.prepare("DELETE FROM project_api_key_usage WHERE created_at < ?");
    // Keep operational usage telemetry bounded; API credentials and keys are unaffected.
    this.pruneUsage.run(Date.now() - 90 * 86400000);
  }

  create(record) {
    const { id, projectId, name, tokenPrefix, tokenHash, scopes, createdAt, expiresAt = null } = record || {};
    if (![id, projectId, name, tokenPrefix, tokenHash].every(v => typeof v === "string" && v.trim()) ||
        !Array.isArray(scopes) || !Number.isSafeInteger(createdAt) ||
        !(expiresAt === null || (Number.isSafeInteger(expiresAt) && expiresAt > createdAt))) {
      throw new ApiKeyStoreError("Invalid API key record.", "INVALID_API_KEY_RECORD");
    }
    this.insert.run(id, projectId, name, tokenPrefix, tokenHash, JSON.stringify(scopes), createdAt, expiresAt);
    return this.getById(id, projectId);
  }

  getByPrefix(prefix) {
    if (typeof prefix !== "string" || !prefix) return null;
    return this.byPrefix.get(prefix) || null;
  }

  getById(id, projectId) {
    return this.byId.get(id, projectId) || null;
  }

  listForProject(projectId) {
    return this.list.all(projectId).map(row => ({
      ...row,
      scopes: JSON.parse(row.scopes_json)
    }));
  }

  markUsed(id, now = Date.now()) {
    this.mark.run(now, id);
  }

  revoke(id, projectId, now = Date.now()) {
    return this.revokeStatement.run(now, id, projectId).changes === 1;
  }

  rotate({ oldKeyId, projectId, record, now = Date.now() } = {}) {
    const { id, projectId: recordProjectId, name, tokenPrefix, tokenHash, scopes, createdAt, expiresAt = null } = record || {};
    if (![oldKeyId, projectId, id, recordProjectId, name, tokenPrefix, tokenHash].every(v => typeof v === "string" && v.trim()) ||
        recordProjectId !== projectId || oldKeyId === id ||
        !/^[A-Za-z0-9_-]{8,32}$/.test(tokenPrefix) || !/^[a-f0-9]{64}$/i.test(tokenHash) ||
        !Array.isArray(scopes) || scopes.length < 1 || scopes.length > 20 ||
        scopes.some(scope => typeof scope !== "string") ||
        !Number.isSafeInteger(createdAt) || createdAt !== now ||
        !(expiresAt === null || (Number.isSafeInteger(expiresAt) && expiresAt > createdAt))) {
      throw new ApiKeyStoreError("Invalid API key rotation record.", "INVALID_API_KEY_RECORD");
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const revoked = this.db.prepare(`
        UPDATE project_api_keys SET revoked_at = ?
        WHERE id = ? AND project_id = ? AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > ?)
      `).run(now, oldKeyId, projectId, now);
      if (revoked.changes !== 1) {
        this.db.exec("ROLLBACK");
        return null;
      }
      this.insert.run(id, projectId, name, tokenPrefix, tokenHash, JSON.stringify(scopes), createdAt, expiresAt);
      this.db.exec("COMMIT");
      return this.getById(id, projectId);
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }


  recordUsage({ id, keyId, projectId, method, route, createdAt = Date.now() }) {
    if (![id, keyId, projectId, method, route].every(value => typeof value === "string" && value.trim()) ||
        !Number.isSafeInteger(createdAt) ||
        !/^(GET|POST|PUT|PATCH|DELETE)$/.test(method) ||
        route.length > 256 || !route.startsWith("/")) {
      throw new ApiKeyStoreError("Invalid API usage event.", "INVALID_API_USAGE");
    }
    this.pruneUsage.run(Date.now() - 90 * 86400000);
    this.insertUsage.run(id, keyId, projectId, method, route, createdAt);
  }

  getUsageSummary(projectId, keyId, since = 0, limit = 100) {
    if (typeof projectId !== "string" || !projectId ||
        typeof keyId !== "string" || !keyId ||
        !Number.isSafeInteger(since) || since < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new ApiKeyStoreError("Invalid API usage query.", "INVALID_API_USAGE_QUERY");
    }
    return this.usageSummary.all(projectId, keyId, since, limit);
  }

  checkConnection() {
    try {
      const integrity = this.db.prepare("PRAGMA quick_check(1)").get();
      return integrity && Object.values(integrity)[0] === "ok";
    } catch {
      return false;
    }
  }

  close() { this.db.close(); }
}
