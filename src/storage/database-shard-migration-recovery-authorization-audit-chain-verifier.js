
/*
 * BALABASE INDEPENDENT RECOVERY AUDIT CHAIN VERIFIER
 * Version: 1.3.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { createHash, timingSafeEqual } from "node:crypto";

export class RecoveryAuditChainVerifierError extends Error {
  constructor(message, code = "AUDIT_VERIFIER_ERROR") {
    super(message);
    this.name = "RecoveryAuditChainVerifierError";
    this.code = code;
  }
}

function digest(value) {
  const canonical = canonicalize(value);

  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value && typeof value === "object") {
    const output = {};

    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) {
        throw new RecoveryAuditChainVerifierError(
          "Undefined values are not allowed.",
          "INVALID_VALUE"
        );
      }

      output[key] = canonicalize(value[key]);
    }

    return output;
  }

  if (
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    throw new RecoveryAuditChainVerifierError(
      "Unsupported value.",
      "INVALID_VALUE"
    );
  }

  return value;
}

function safeEqualHex(left, right) {
  if (
    typeof left !== "string" ||
    typeof right !== "string" ||
    !/^[a-f0-9]{64}$/.test(left) ||
    !/^[a-f0-9]{64}$/.test(right)
  ) {
    return false;
  }

  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");

  return a.length === b.length && timingSafeEqual(a, b);
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier {
  verify(chain) {
    try {
      if (
        !chain ||
        chain.format !== "BALABASE_RECOVERY_AUDIT_CHAIN" ||
        chain.version !== 1 ||
        chain.algorithm !== "SHA-256" ||
        typeof chain.requestId !== "string" ||
        !chain.requestId.trim() ||
        !Array.isArray(chain.entries) ||
        chain.entries.length === 0
      ) {
        return Object.freeze({
          valid: false,
          reason: "INVALID_CHAIN_FORMAT"
        });
      }

      if (chain.eventCount !== chain.entries.length) {
        return Object.freeze({
          valid: false,
          reason: "EVENT_COUNT_MISMATCH"
        });
      }

      const seen = new Set();
      let previousHash = "GENESIS";

      for (let index = 0; index < chain.entries.length; index += 1) {
        const entry = chain.entries[index];

        if (
          !entry ||
          entry.index !== index ||
          entry.previousHash !== previousHash
        ) {
          return Object.freeze({
            valid: false,
            reason: "CHAIN_LINK_MISMATCH"
          });
        }

        const event = entry.event;

        if (
          !event ||
          typeof event !== "object" ||
          event.requestId !== chain.requestId ||
          typeof event.eventId !== "string" ||
          !event.eventId.trim() ||
          typeof event.actorId !== "string" ||
          !event.actorId.trim() ||
          typeof event.eventType !== "string" ||
          !event.eventType.trim() ||
          !Number.isFinite(Date.parse(event.createdAt))
        ) {
          return Object.freeze({
            valid: false,
            reason: "INVALID_EVENT"
          });
        }

        if (seen.has(event.eventId)) {
          return Object.freeze({
            valid: false,
            reason: "DUPLICATE_EVENT"
          });
        }

        seen.add(event.eventId);

        const eventHash = digest(event);

        if (!safeEqualHex(eventHash, entry.eventHash)) {
          return Object.freeze({
            valid: false,
            reason: "EVENT_HASH_MISMATCH"
          });
        }

        const calculatedEntryHash = digest({
          index,
          event,
          eventHash,
          previousHash
        });

        if (!safeEqualHex(calculatedEntryHash, entry.hash)) {
          return Object.freeze({
            valid: false,
            reason: "ENTRY_HASH_MISMATCH"
          });
        }

        previousHash = entry.hash;
      }

      if (!safeEqualHex(previousHash, chain.headHash)) {
        return Object.freeze({
          valid: false,
          reason: "HEAD_HASH_MISMATCH"
        });
      }

      return Object.freeze({
        valid: true,
        reason: "INDEPENDENT_VERIFICATION_PASSED",
        eventCount: chain.entries.length,
        requestId: chain.requestId,
        headHash: previousHash,
        readOnly: true
      });
    } catch {
      return Object.freeze({
        valid: false,
        reason: "VERIFICATION_ERROR"
      });
    }
  }
}
