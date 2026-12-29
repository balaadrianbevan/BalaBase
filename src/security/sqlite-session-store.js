
/*
 * BALABASE SQLITE SESSION STORAGE
 * Module: Persistent Session Database
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Database: SQLite
 * Runtime: Node.js 22.13+
 *
 * Stores hashed session tokens, never raw tokens.
 * This module must run only on the backend server.
 */

import { DatabaseSync } from "node:sqlite";
import {
  mkdirSync,
  chmodSync
} from "node:fs";

import path from "node:path";
import { randomUUID } from "node:crypto";

import { SessionStore } from "./session-store.js";

function validateTokenHash(tokenHash) {
  if (
    typeof tokenHash !== "string" ||
    !/^[a-f0-9]{64}$/i.test(tokenHash)
  ) {
    throw new TypeError("Invalid session token hash.");
  }
}

function validateUserId(userId) {
  if (
    typeof userId !== "string" ||
    userId.trim().length === 0
  ) {
    throw new TypeError("Invalid user ID.");
  }
}

export class SQLiteSessionStore extends SessionStore {
  constructor(databasePath = "./data/balabase-sessions.sqlite") {
    super();

    if (
      typeof databasePath !== "string" ||
      databasePath.trim() === ""
    ) {
      throw new TypeError("A database path is required.");
    }

    const absolutePath = path.resolve(databasePath);

    mkdirSync(path.dirname(absolutePath), {
      recursive: true,
      mode: 0o700
    });

    this.db = new DatabaseSync(absolutePath);

    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        session_id TEXT,
        device_name TEXT,
        user_agent TEXT,
        last_seen_at TEXT
      );
    `);

    const columns = new Set(
      this.db.prepare("PRAGMA table_info(sessions)").all().map(column => column.name)
    );
    for (const [name, definition] of [
      ["session_id", "TEXT"],
      ["device_name", "TEXT"],
      ["user_agent", "TEXT"],
      ["last_seen_at", "TEXT"]
    ]) {
      if (!columns.has(name)) {
        this.db.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${definition}`);
      }
    }

    // Backfill stable IDs for pre-device-management sessions so legacy
    // sessions can be listed and individually revoked after the upgrade.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const legacyRows = this.db.prepare(
        "SELECT token_hash FROM sessions WHERE session_id IS NULL"
      ).all();
      const assignSessionId = this.db.prepare(
        "UPDATE sessions SET session_id = ? WHERE token_hash = ? AND session_id IS NULL"
      );
      for (const row of legacyRows) {
        assignSessionId.run(randomUUID(), row.token_hash);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      this.db.close();
      throw error;
    }

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_session_id
      ON sessions(session_id)
      WHERE session_id IS NOT NULL;
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS
      idx_sessions_user_id
      ON sessions(user_id);
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS
      idx_sessions_expires_at
      ON sessions(expires_at);
    `);

    try {
      chmodSync(absolutePath, 0o600);
    } catch {
      // File permissions may vary by operating system.
    }

    this.insertStatement = this.db.prepare(`
      INSERT INTO sessions (
        token_hash,
        user_id,
        created_at,
        expires_at,
        session_id,
        device_name,
        user_agent,
        last_seen_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?);
    `);

    this.getStatement = this.db.prepare(`
      SELECT user_id, created_at, expires_at, session_id, device_name, user_agent, last_seen_at
      FROM sessions
      WHERE token_hash = ?;
    `);

    this.deleteStatement = this.db.prepare(`
      DELETE FROM sessions
      WHERE token_hash = ?;
    `);

    this.deleteUserStatement = this.db.prepare(`
      DELETE FROM sessions
      WHERE user_id = ?;
    `);

    this.deleteExpiredStatement = this.db.prepare(`
      DELETE FROM sessions
      WHERE expires_at <= ?;
    `);
  }

  async create(tokenHash, session) {
    validateTokenHash(tokenHash);

    if (!session || typeof session !== "object") {
      throw new TypeError("A valid session is required.");
    }

    validateUserId(session.userId);

    const createdAt = Date.parse(session.createdAt);
    const expiresAt = Date.parse(session.expiresAt);

    if (
      !Number.isFinite(createdAt) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= createdAt
    ) {
      throw new TypeError("Invalid session timestamps.");
    }

    this.deleteExpiredStatement.run(
      new Date().toISOString()
    );

    this.insertStatement.run(
      tokenHash,
      session.userId,
      new Date(createdAt).toISOString(),
      new Date(expiresAt).toISOString(),
      typeof session.sessionId === "string" ? session.sessionId : randomUUID(),
      typeof session.deviceName === "string" ? session.deviceName.slice(0, 80) : null,
      typeof session.userAgent === "string" ? session.userAgent.slice(0, 512) : null,
      new Date(createdAt).toISOString()
    );

    return true;
  }

  async get(tokenHash) {
    validateTokenHash(tokenHash);

    const row = this.getStatement.get(tokenHash);

    if (!row) {
      return null;
    }

    const now = new Date();
    if (Date.parse(row.expires_at) <= now.getTime()) {
      this.deleteStatement.run(tokenHash);
      return null;
    }
    const lastSeenAt = now.toISOString();
    this.db.prepare(
      "UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?"
    ).run(lastSeenAt, tokenHash);

    return {
      userId: row.user_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      sessionId: row.session_id,
      deviceName: row.device_name,
      userAgent: row.user_agent,
      lastSeenAt,
      revoked: false
    };
  }

  async delete(tokenHash) {
    validateTokenHash(tokenHash);

    const result = this.deleteStatement.run(tokenHash);

    return result.changes > 0;
  }

  async deleteAllForUser(userId) {
    validateUserId(userId);

    this.deleteUserStatement.run(userId);

    return true;
  }

  async listForUser(userId) {
    validateUserId(userId);
    const rows = this.db.prepare(`
      SELECT session_id, created_at, expires_at, device_name, user_agent, last_seen_at
      FROM sessions
      WHERE user_id = ? AND expires_at > ?
      ORDER BY created_at DESC
    `).all(userId, new Date().toISOString());
    return rows.map(row => ({
      sessionId: row.session_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      deviceName: row.device_name,
      userAgent: row.user_agent,
      lastSeenAt: row.last_seen_at
    }));
  }

  async deleteBySessionId(userId, sessionId) {
    validateUserId(userId);
    if (typeof sessionId !== "string" || !sessionId.trim()) {
      throw new TypeError("A session ID is required.");
    }
    return this.db.prepare(
      "DELETE FROM sessions WHERE user_id = ? AND session_id = ?"
    ).run(userId, sessionId).changes > 0;
  }

  async checkConnection() {
    const result = this.db.prepare(
      "SELECT 1 AS connected"
    ).get();

    return result?.connected === 1;
  }

  close() {
    this.db.close();
  }
}
