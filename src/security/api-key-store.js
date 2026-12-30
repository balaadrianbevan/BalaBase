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

  checkConnection() {
    try { this.db.prepare("SELECT 1").get(); return true; }
    catch { return false; }
  }

  close() { this.db.close(); }
}
