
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

import { SessionStore } from "./session-store.js";
import { SQLiteCommittedWriteWatermark } from "../storage/sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "../storage/sqlite-committed-write-operation.js";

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
        expires_at TEXT NOT NULL
      );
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

    this.watermark = new SQLiteCommittedWriteWatermark(this.db);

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
        expires_at
      )
      VALUES (?, ?, ?, ?);
    `);

    this.getStatement = this.db.prepare(`
      SELECT user_id, created_at, expires_at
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

    runSQLiteCommittedWrite(this.db, this.watermark, () => {
      this.deleteExpiredStatement.run(new Date().toISOString());
      this.insertStatement.run(
        tokenHash, session.userId,
        new Date(createdAt).toISOString(),
        new Date(expiresAt).toISOString()
      );
    });

    return true;
  }

  async get(tokenHash) {
    validateTokenHash(tokenHash);

    const row = this.getStatement.get(tokenHash);

    if (!row) {
      return null;
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      runSQLiteCommittedWrite(this.db, this.watermark, () => {
        const result = this.deleteStatement.run(tokenHash);
        return { changed: Number(result.changes) > 0, value: null };
      });
      return null;
    }

    return {
      userId: row.user_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      revoked: false
    };
  }

  async delete(tokenHash) {
    validateTokenHash(tokenHash);

    return runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const result = this.deleteStatement.run(tokenHash);
      const deleted = Number(result.changes) > 0;
      return { changed: deleted, value: deleted };
    });
  }

  async deleteAllForUser(userId) {
    validateUserId(userId);

    return runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const result = this.deleteUserStatement.run(userId);
      return { changed: Number(result.changes) > 0, value: true };
    });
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
