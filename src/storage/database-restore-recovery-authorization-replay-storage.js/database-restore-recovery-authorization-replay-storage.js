
/*
 * BALABASE AUTHORIZATION REPLAY STORAGE
 * Version: 1.0.0
 *
 * Persistent SQLite-backed authorization replay protection.
 *
 * Features:
 * - Atomic authorization ID claims.
 * - Persistent replay records.
 * - Expiration-aware claims.
 * - SQLite durability verification.
 * - Transaction-safe concurrent claims.
 * - Connection health monitoring.
 * - Graceful connection shutdown.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22+
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  configureSQLiteDurability
} from "./sqlite-durability-policy.js";

import {
  verifySQLiteDurability
} from "./sqlite-durability-verifier.js";

export class DatabaseRestoreRecoveryAuthorizationReplayStorage {
  constructor(options = {}) {
    this.closed = false;
    this.database = null;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("A valid clock is required.");
    }

    const databasePath =
      options.databasePath ||
      "./data/balabase-authorization-replay.sqlite";

    if (
      typeof databasePath !== "string" ||
      !databasePath.trim()
    ) {
      throw new TypeError("A valid database path is required.");
    }

    if (databasePath !== ":memory:") {
      mkdirSync(dirname(resolve(databasePath)), {
        recursive: true
      });
    }

    this.database = new DatabaseSync(databasePath);

    try {
      const durabilityOptions = {
        journalMode: options.journalMode ?? "DELETE",
        synchronous: options.synchronous ?? "FULL",
        busyTimeout: options.busyTimeout ?? 5000,
        foreignKeys: true
      };

      this.durabilityConfiguration =
        configureSQLiteDurability(
          this.database,
          durabilityOptions
        );

      this.durabilityVerification =
        verifySQLiteDurability(
          this.database,
          this.durabilityConfiguration.requested
        );

      if (!this.durabilityVerification.valid) {
        throw new Error(
          "Replay storage durability verification failed: " +
          JSON.stringify(
            this.durabilityVerification.failures
          )
        );
      }

      this.initialize();
    } catch (error) {
      try {
        this.database.close();
      } catch {
        // Preserve initialization failure.
      }

      this.closed = true;
      throw error;
    }
  }

  initialize() {
    this.assertOpen();

    this.database.exec(`
      CREATE TABLE IF NOT EXISTS authorization_replay_claims (
        authorization_id TEXT PRIMARY KEY,
        claimed_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        principal_id TEXT,
        action TEXT,
        resource_id TEXT,
        record_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_authorization_replay_expiration
      ON authorization_replay_claims(expires_at);
    `);
  }

  assertOpen() {
    if (this.closed) {
      throw new Error(
        "Authorization replay database is closed."
      );
    }
  }

  validateId(value) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 256
    ) {
      throw new TypeError(
        "A valid authorization ID is required."
      );
    }

    return value.trim();
  }

  validateRecord(record) {
    if (
      !record ||
      typeof record !== "object" ||
      Array.isArray(record)
    ) {
      throw new TypeError(
        "A valid replay record is required."
      );
    }

    if (
      !Number.isSafeInteger(record.expiresAt) ||
      record.expiresAt <= this.clock()
    ) {
      throw new TypeError(
        "A future expiration timestamp is required."
      );
    }

    return JSON.stringify(record);
  }

  /*
   * ATOMIC SINGLE-USE CLAIM
   *
   * BEGIN IMMEDIATE serializes competing writers.
   * The primary key prevents duplicate authorization IDs.
   */

  async putIfAbsent(authorizationId, record) {
    this.assertOpen();

    const id = this.validateId(authorizationId);
    const recordJSON = this.validateRecord(record);
    const now = this.clock();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      // Expired claims are no longer valid.
      this.database.prepare(`
        DELETE FROM authorization_replay_claims
        WHERE authorization_id = ?
          AND expires_at <= ?
      `).run(id, now);

      const result = this.database.prepare(`
        INSERT INTO authorization_replay_claims (
          authorization_id,
          claimed_at,
          expires_at,
          principal_id,
          action,
          resource_id,
          record_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(authorization_id) DO NOTHING
      `).run(
        id,
        now,
        record.expiresAt,
        record.principalId ?? null,
        record.action ?? null,
        record.resourceId ?? null,
        recordJSON
      );

      const inserted = Number(result.changes) === 1;

      this.database.exec("COMMIT");

      return inserted;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve original operation failure.
      }

      throw error;
    }
  }

  /*
   * EXPIRED RECORD CLEANUP
   */

  async cleanupExpired() {
    this.assertOpen();

    const now = this.clock();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const result = this.database.prepare(`
        DELETE FROM authorization_replay_claims
        WHERE expires_at <= ?
      `).run(now);

      this.database.exec("COMMIT");

      return {
        success: true,
        deleted: Number(result.changes)
      };
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve original error.
      }

      throw error;
    }
  }

  /*
   * CONNECTION HEALTH
   */

  async checkConnection() {
    if (this.closed) {
      return {
        connected: false,
        provider: "BalaBase SQLite Authorization Replay Storage"
      };
    }

    try {
      this.database.prepare("SELECT 1").get();

      const durability =
        verifySQLiteDurability(
          this.database,
          this.durabilityConfiguration.requested
        );

      return {
        connected: durability.valid,
        provider: "BalaBase SQLite Authorization Replay Storage",
        durabilityReady: durability.valid,
        durability
      };
    } catch (error) {
      return {
        connected: false,
        provider: "BalaBase SQLite Authorization Replay Storage",
        durabilityReady: false,
        error: error.message
      };
    }
  }

  /*
   * CONNECTION SHUTDOWN
   */

  close() {
    if (this.closed) {
      return;
    }

    this.database.close();
    this.closed = true;
  }
}
