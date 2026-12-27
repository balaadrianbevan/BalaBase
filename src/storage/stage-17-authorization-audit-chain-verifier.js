/*
 * BALABASE AUTHORIZATION AUDIT CHAIN VERIFIER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 *
 * Verifies records created by
 * Stage17AuthorizationAuditIntegrity.
 */

import { createHash } from "node:crypto";

const GENESIS = "0".repeat(64);

export class Stage17AuthorizationAuditChainVerifier {
  verify(records = []) {
    if (!Array.isArray(records)) {
      throw new TypeError("Audit records must be an array");
    }

    let previousHash = GENESIS;
    let expectedSequence = 1;

    for (const record of records) {
      if (!record || typeof record !== "object") {
        return this.failure(expectedSequence, "INVALID_RECORD");
      }

      if (
        record.sequence !== expectedSequence ||
        record.previousHash !== previousHash
      ) {
        return this.failure(expectedSequence, "CHAIN_LINK_MISMATCH");
      }

      const payload = {
        sequence: record.sequence,
        previousHash: record.previousHash,
        eventType: record.eventType,
        authorizationId: record.authorizationId ?? null,
        principalId: record.principalId ?? null,
        projectId: record.projectId ?? null,
        resourceId: record.resourceId ?? null,
        operatorReference: record.operatorReference ?? null,
        timestamp: record.timestamp
      };

      if (
        typeof payload.eventType !== "string" ||
        !Number.isSafeInteger(payload.timestamp)
      ) {
        return this.failure(expectedSequence, "INVALID_PAYLOAD");
      }

      const expectedHash = createHash("sha256")
        .update(JSON.stringify(payload), "utf8")
        .digest("hex");

      if (record.hash !== expectedHash) {
        return this.failure(expectedSequence, "HASH_MISMATCH");
      }

      previousHash = expectedHash;
      expectedSequence += 1;
    }

    return Object.freeze({
      valid: true,
      verifiedRecords: records.length,
      finalHash: previousHash
    });
  }

  failure(sequence, reason) {
    return Object.freeze({
      valid: false,
      failedSequence: sequence,
      reason
    });
  }
}
