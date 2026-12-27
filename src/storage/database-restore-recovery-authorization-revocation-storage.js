
/*
 * BALABASE AUTHORIZATION REVOCATION STORAGE
 * Version: 1.0.0
 *
 * Persistent SQLite storage for revoked authorization decisions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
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

export class DatabaseRestoreRecoveryAuthorizationRevocationStorage {
  constructor(options = {}) {
    const filePath = options.filePath ??
      "./data/balabase-authorization-revocations.sqlite";

    this.filePath = resolve(filePath);
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    mkdirSync(dirname(this.filePath), { recursive: true });

    this.database = new DatabaseSync(this.filePath);

    configureSQLiteDurability(this.database, {
      journalMode: "DELETE",
      synchronous: "FULL",
      busyTimeout: 5000,
      foreignKeys: true
    });

    const durability = verifySQLiteDurability(this.database);

    if (!durability.valid) {
      this.database.close();
      throw new Error("Revocation storage durability verification failed");
    }

    this.database.exec(`
      CREATE TABLE IF NOT EXISTS authorization_revocations (
        authorization_id TEXT PRIMARY KEY,
        revoked_at INTEGER NOT NULL,
        operator_reference TEXT NOT NULL,
        reason TEXT,
        evidence_reference TEXT,
        record_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        authorization_revocations_revoked_at_idx
      ON authorization_revocations(revoked_at);
    `);

    this.closed = false;
  }

  assertOpen() {
    if (this.closed) {
      throw new Error("Revocation storage is closed");
    }
  }

  get(authorizationId) {
    this.assertOpen();

    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required");
    }

    const row = this.database.prepare(`
      SELECT record_json
      FROM authorization_revocations
      WHERE authorization_id = ?
    `).get(authorizationId);

    return row ? JSON.parse(row.record_json) : null;
  }

  put(authorizationId, record) {
    this.assertOpen();

    if (
      typeof authorizationId !== "string" ||
      !authorizationId.trim()
    ) {
      throw new TypeError("authorizationId is required");
    }

    if (!record || typeof record !== "object") {
      throw new TypeError("Revocation record is required");
    }

    if (record.revoked !== true) {
      throw new Error("Revocation record must be revoked");
    }

    if (
      typeof record.operatorReference !== "string" ||
      !record.operatorReference.trim()
    ) {
      throw new TypeError("operatorReference is required");
    }

    if (!Number.isSafeInteger(record.revokedAt)) {
      throw new TypeError("revokedAt must be a safe integer");
    }

    const json = JSON.stringify(record);

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.database.prepare(`
        INSERT INTO authorization_revocations (
          authorization_id,
          revoked_at,
          operator_reference,
          reason,
          evidence_reference,
          record_json
        )
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(authorization_id) DO UPDATE SET
          revoked_at = excluded.revoked_at,
          operator_reference = excluded.operator_reference,
          reason = excluded.reason,
          evidence_reference = excluded.evidence_reference,
          record_json = excluded.record_json
      `).run(
        authorizationId,
        record.revokedAt,
        record.operatorReference,
        record.reason ?? null,
        record.evidenceReference ?? null,
        json
      );

      this.database.exec("COMMIT");
      return true;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the original failure.
      }

      throw error;
    }
  }

  checkConnection() {
    this.assertOpen();

    this.database.prepare("SELECT 1").get();

    const durability = verifySQLiteDurability(this.database);

    return {
      connected: true,
      durabilityReady: durability.valid
    };
  }

  close() {
    if (this.closed) return;

    this.database.close();
    this.closed = true;
  }
}
