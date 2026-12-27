/*
 * BALABASE AUTHORIZATION PERSISTENCE HEALTH
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { AuthorizationDatabaseValidator } from "./authorization-database-validator.js";
import { AuthorizationAuditChainVerifier } from "./authorization-audit-chain-verifier.js";

export class AuthorizationPersistenceHealth {
  constructor(options = {}) {
    if (!options.database) {
      throw new TypeError("database is required");
    }

    this.database = options.database;
    this.auditVerifier =
      options.auditVerifier ?? new AuthorizationAuditChainVerifier();
  }

  check() {
    try {
      AuthorizationDatabaseValidator.assertOpen(this.database);

      const requiredTables = [
        "balabase_restore_authorization_revocations",
        "balabase_restore_authorization_replays",
        "balabase_restore_authorization_audit"
      ];

      for (const table of requiredTables) {
        const result = this.database.prepare(`
          SELECT name FROM sqlite_master
          WHERE type = 'table' AND name = ?
        `).get(table);

        if (!result) {
          throw new Error("Required authorization table missing");
        }
      }

      const rows = this.database.prepare(`
        SELECT sequence, event_json, previous_hash, entry_hash, recorded_at
        FROM balabase_restore_authorization_audit
        ORDER BY sequence ASC
      `).all();

      const entries = rows.map(row => ({
        sequence: Number(row.sequence),
        event: JSON.parse(row.event_json),
        previousHash: row.previous_hash,
        entryHash: row.entry_hash,
        recordedAt: Number(row.recorded_at)
      }));

      const audit = this.auditVerifier.verify(entries);

      if (!audit.valid) {
        throw new Error("Authorization audit integrity check failed");
      }

      return Object.freeze({
        ready: true,
        auditValid: true,
        auditEntries: audit.count
      });
    } catch {
      return Object.freeze({
        ready: false,
        auditValid: false,
        auditEntries: null
      });
    }
  }
}
