
/*
 * BALABASE RECOVERY AUTHORIZATION AUDIT HASH CHAIN
 * Version: 1.0.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Creates a deterministic SHA-256 hash chain over audit events.
 * Read-only: never changes source events.
 */

import { createHash } from "node:crypto";

const FORMAT = "BALABASE_RECOVERY_AUTHORIZATION_AUDIT_CHAIN";
const FORMAT_VERSION = 1;
const GENESIS_HASH = "0".repeat(64);

export class RecoveryAuthorizationAuditChainError extends Error {
  constructor(message, code = "AUDIT_CHAIN_ERROR") {
    super(message);
    this.name = "RecoveryAuthorizationAuditChainError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuthorizationAuditChainError(message, code);
}

function canonicalize(value, seen = new WeakSet()) {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      fail("Non-finite numbers are not supported.", "INVALID_EVENT_DATA");
    }
    return value;
  }

  if (typeof value !== "object") {
    fail("Unsupported audit event value.", "INVALID_EVENT_DATA");
  }

  if (seen.has(value)) {
    fail("Circular event data is not supported.", "CIRCULAR_EVENT_DATA");
  }

  seen.add(value);

  let result;

  if (Array.isArray(value)) {
    result = value.map(item => canonicalize(item, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      fail("Audit events must contain plain objects.", "INVALID_EVENT_DATA");
    }

    result = {};

    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) {
        fail("Undefined values are not supported.", "INVALID_EVENT_DATA");
      }

      result[key] = canonicalize(value[key], seen);
    }
  }

  seen.delete(value);
  return result;
}

function serializeCanonical(value) {
  return JSON.stringify(canonicalize(value));
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function validateEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    fail("A non-empty audit event list is required.", "INVALID_EVENTS");
  }

  const seenIds = new Set();
  let previousTimestamp = -Infinity;
  let requestId = null;

  for (const event of events) {
    if (
      !event ||
      typeof event !== "object" ||
      Array.isArray(event) ||
      typeof event.eventId !== "string" ||
      !event.eventId.trim() ||
      typeof event.requestId !== "string" ||
      !event.requestId.trim() ||
      typeof event.actorId !== "string" ||
      !event.actorId.trim() ||
      typeof event.eventType !== "string" ||
      !event.eventType.trim() ||
      typeof event.createdAt !== "string"
    ) {
      fail("An audit event is missing required fields.", "INVALID_EVENT");
    }

    if (seenIds.has(event.eventId)) {
      fail("Duplicate audit event identifiers were found.", "DUPLICATE_EVENT");
    }

    seenIds.add(event.eventId);

    const timestamp = Date.parse(event.createdAt);

    if (!Number.isFinite(timestamp) || timestamp < previousTimestamp) {
      fail("Audit events must have valid, ordered timestamps.", "EVENT_ORDER_INVALID");
    }

    previousTimestamp = timestamp;

    if (requestId === null) {
      requestId = event.requestId;
    } else if (event.requestId !== requestId) {
      fail("All events must belong to the same request.", "REQUEST_SCOPE_MISMATCH");
    }

    serializeCanonical(event);
  }

  return requestId;
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditChain {
  create(events) {
    const requestId = validateEvents(events);
    let previousHash = GENESIS_HASH;

    const entries = events.map((event, index) => {
      const canonicalEvent = canonicalize(event);

      const eventHash = sha256([
        previousHash,
        serializeCanonical(canonicalEvent)
      ].join("\n"));

      const entry = Object.freeze({
        sequence: index + 1,
        eventId: event.eventId,
        previousHash,
        eventHash
      });

      previousHash = eventHash;
      return entry;
    });

    return Object.freeze({
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      algorithm: "SHA-256",
      requestId,
      eventCount: entries.length,
      genesisHash: GENESIS_HASH,
      headHash: previousHash,
      entries: Object.freeze(entries)
    });
  }
}

export const RECOVERY_AUDIT_CHAIN_FORMAT = FORMAT;
export const RECOVERY_AUDIT_CHAIN_VERSION = FORMAT_VERSION;
