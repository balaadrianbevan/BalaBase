/*
 * BALABASE AUTHORIZATION AUDIT CHAIN VERIFIER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { AuthorizationAuditHash } from "./authorization-audit-hash.js";

export class AuthorizationAuditChainVerifier {
  verify(entries = []) {
    if (!Array.isArray(entries)) {
      throw new TypeError("Audit entries must be an array");
    }

    let previousHash = "GENESIS";
    let previousSequence = 0;

    for (const entry of entries) {
      if (
        !entry ||
        !Number.isSafeInteger(entry.sequence) ||
        entry.sequence <= previousSequence ||
        typeof entry.event !== "object" ||
        entry.event === null ||
        typeof entry.previousHash !== "string" ||
        typeof entry.entryHash !== "string"
      ) {
        return Object.freeze({
          valid: false,
          reason: "invalid-entry",
          sequence: entry?.sequence ?? null
        });
      }

      const eventJson = JSON.stringify(entry.event);

      if (entry.previousHash !== previousHash) {
        return Object.freeze({
          valid: false,
          reason: "previous-hash-mismatch",
          sequence: entry.sequence
        });
      }

      const expected = AuthorizationAuditHash.calculate(
        previousHash,
        eventJson
      );

      if (expected !== entry.entryHash) {
        return Object.freeze({
          valid: false,
          reason: "entry-hash-mismatch",
          sequence: entry.sequence
        });
      }

      previousHash = entry.entryHash;
      previousSequence = entry.sequence;
    }

    return Object.freeze({
      valid: true,
      count: entries.length,
      finalHash: previousHash
    });
  }
}
