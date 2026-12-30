/*
 * BALABASE AUTHORIZATION REPLAY STORAGE
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

export class AuthorizationReplayStorage {
  constructor({ database, clock = Date.now } = {}) {
    if (!database || typeof database.prepare !== "function") {
      throw new TypeError("A compatible database is required.");
    }
    if (typeof clock !== "function") {
      throw new TypeError("Clock must be a function.");
    }

    this.database = database;
    this.clock = clock;
    this.insertStatement = database.prepare(`
      INSERT INTO restore_authorization_replays (
        replay_key, created_at, expires_at
      ) VALUES (?, ?, ?)
      ON CONFLICT(replay_key) DO NOTHING
    `);
    this.cleanupStatement = database.prepare(`
      DELETE FROM restore_authorization_replays WHERE expires_at <= ?
    `);
  }

  putIfAbsent(key, recordOrExpiry) {
    if (typeof key !== "string" || key.length < 8 || key.length > 2048) {
      throw new TypeError("Invalid replay key.");
    }

    const now = this.clock();
    const expiresAt = typeof recordOrExpiry === "number"
      ? recordOrExpiry
      : recordOrExpiry?.expiresAt;

    if (
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= now ||
      expiresAt > now + 86400000
    ) {
      throw new RangeError("Invalid replay expiration.");
    }

    const digest = createHash("sha256").update(key).digest("hex");
    const result = this.insertStatement.run(digest, now, expiresAt);
    return Number(result.changes) === 1;
  }

  cleanup() {
    const result = this.cleanupStatement.run(this.clock());
    return Number(result.changes);
  }
}