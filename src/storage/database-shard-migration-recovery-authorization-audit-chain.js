
/*
 * BALABASE RECOVERY AUTHORIZATION AUDIT HASH CHAIN
 * Version: 1.3.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

export class RecoveryAuditChainError extends Error {
  constructor(message, code = "AUDIT_CHAIN_ERROR") {
    super(message);
    this.name = "RecoveryAuditChainError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuditChainError(message, code);
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value && typeof value === "object") {
    const result = {};

    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) {
        fail("Undefined values are not permitted.", "INVALID_VALUE");
      }
      result[key] = canonicalize(value[key]);
    }

    return result;
  }

  if (
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    fail("Unsupported value.", "INVALID_VALUE");
  }

  return value;
}

function hash(value) {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(value)))
    .digest("hex");
}

function validateEvent(event, index, requestId, seen) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    fail("Invalid audit event.", "INVALID_EVENT");
  }

  for (const field of [
    "eventId",
    "requestId",
    "actorId",
    "eventType",
    "createdAt"
  ]) {
    if (
      typeof event[field] !== "string" ||
      !event[field].trim()
    ) {
      fail(`Invalid event field: ${field}`, "INVALID_EVENT");
    }
  }

  if (event.requestId !== requestId) {
    fail("Events belong to different requests.", "REQUEST_SCOPE_MISMATCH");
  }

  if (seen.has(event.eventId)) {
    fail("Duplicate event identifier.", "DUPLICATE_EVENT");
  }

  if (!Number.isFinite(Date.parse(event.createdAt))) {
    fail("Invalid event timestamp.", "INVALID_TIMESTAMP");
  }

  seen.add(event.eventId);
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditChain {
  create(events) {
    if (!Array.isArray(events) || events.length === 0) {
      fail("At least one audit event is required.", "EVENTS_REQUIRED");
    }

    const requestId = events[0]?.requestId;

    if (typeof requestId !== "string" || !requestId.trim()) {
      fail("A valid request ID is required.", "INVALID_REQUEST_ID");
    }

    const seen = new Set();
    const entries = [];
    let previousHash = "GENESIS";

    for (let index = 0; index < events.length; index += 1) {
      const event = canonicalize(events[index]);

      validateEvent(event, index, requestId, seen);

      const eventHash = hash(event);

      const entryPayload = {
        index,
        event,
        eventHash,
        previousHash
      };

      const entryHash = hash(entryPayload);

      entries.push(Object.freeze({
        ...entryPayload,
        hash: entryHash
      }));

      previousHash = entryHash;
    }

    return Object.freeze({
      format: "BALABASE_RECOVERY_AUDIT_CHAIN",
      version: 1,
      algorithm: "SHA-256",
      requestId,
      eventCount: entries.length,
      entries: Object.freeze(entries),
      headHash: previousHash
    });
  }

  verify(chain) {
    if (!chain || typeof chain !== "object") {
      return Object.freeze({
        valid: false,
        reason: "INVALID_CHAIN"
      });
    }

    if (
      chain.format !== "BALABASE_RECOVERY_AUDIT_CHAIN" ||
      chain.version !== 1 ||
      chain.algorithm !== "SHA-256" ||
      !Array.isArray(chain.entries) ||
      chain.entries.length === 0
    ) {
      return Object.freeze({
        valid: false,
        reason: "INVALID_CHAIN_FORMAT"
      });
    }

    const seen = new Set();
    let previousHash = "GENESIS";

    try {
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

        validateEvent(
          entry.event,
          index,
          chain.requestId,
          seen
        );

        const eventHash = hash(entry.event);

        if (eventHash !== entry.eventHash) {
          return Object.freeze({
            valid: false,
            reason: "EVENT_HASH_MISMATCH"
          });
        }

        const expectedHash = hash({
          index,
          event: entry.event,
          eventHash,
          previousHash
        });

        if (expectedHash !== entry.hash) {
          return Object.freeze({
            valid: false,
            reason: "ENTRY_HASH_MISMATCH"
          });
        }

        previousHash = entry.hash;
      }

      if (
        chain.eventCount !== chain.entries.length ||
        chain.headHash !== previousHash
      ) {
        return Object.freeze({
          valid: false,
          reason: "HEAD_HASH_MISMATCH"
        });
      }

      return Object.freeze({
        valid: true,
        reason: "CHAIN_VALID",
        eventCount: chain.entries.length,
        headHash: previousHash
      });
    } catch {
      return Object.freeze({
        valid: false,
        reason: "INVALID_CHAIN_DATA"
      });
    }
  }
}
