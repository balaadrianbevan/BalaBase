
/*
 * BALABASE DATABASE RESTORE RECOVERY NOTIFICATION OUTBOX
 * Version: 1.1.0
 *
 * Persistent JSON-backed notification storage.
 *
 * Atomic replacement protects readers from partial files.
 * Cross-process mutation coordination must be provided
 * by DatabaseRestoreRecoveryCoordinatedOutbox.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const VERSION = 1;

const VALID_STATUSES = new Set([
  "pending",
  "processing",
  "sent",
  "failed"
]);

function assertNonEmptyString(value, name) {
  if (
    typeof value !== "string" ||
    value.trim().length === 0
  ) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function validatePayload(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new TypeError("Notification payload must be an object");
  }

  try {
    const encoded = JSON.stringify(payload);

    if (encoded === undefined) {
      throw new Error("Payload is not serializable");
    }

    JSON.parse(encoded);
  } catch (error) {
    throw new TypeError(
      "Notification payload must be JSON serializable",
      { cause: error }
    );
  }
}

function validateRecord(record) {
  if (!record || typeof record !== "object") {
    throw new TypeError("Notification record is invalid");
  }

  assertNonEmptyString(record.id, "id");
  assertNonEmptyString(record.dedupeKey, "dedupeKey");
  assertNonEmptyString(record.type, "type");

  if (!VALID_STATUSES.has(record.status)) {
    throw new Error("Invalid notification status");
  }

  if (
    !Number.isInteger(record.attempts) ||
    record.attempts < 0
  ) {
    throw new Error("Invalid notification attempts");
  }

  if (
    !Number.isFinite(record.createdAt) ||
    !Number.isFinite(record.updatedAt)
  ) {
    throw new Error("Invalid notification timestamps");
  }

  validatePayload(record.payload);

  for (const field of ["lastAttemptAt", "sentAt"]) {
    if (
      record[field] !== null &&
      record[field] !== undefined &&
      !Number.isFinite(record[field])
    ) {
      throw new Error(`Invalid notification ${field}`);
    }
  }

  if (
    record.lastError !== null &&
    record.lastError !== undefined &&
    typeof record.lastError !== "string"
  ) {
    throw new Error("Invalid notification lastError");
  }
}

function validateState(state) {
  if (
    !state ||
    typeof state !== "object" ||
    state.version !== VERSION ||
    !Array.isArray(state.notifications)
  ) {
    throw new Error("Notification outbox state is invalid");
  }

  const ids = new Set();
  const dedupeKeys = new Set();

  for (const record of state.notifications) {
    validateRecord(record);

    if (ids.has(record.id)) {
      throw new Error("Duplicate notification ID");
    }

    if (dedupeKeys.has(record.dedupeKey)) {
      throw new Error("Duplicate notification deduplication key");
    }

    ids.add(record.id);
    dedupeKeys.add(record.dedupeKey);
  }
}

export class DatabaseRestoreRecoveryNotificationOutbox {
  constructor(options = {}) {
    const {
      filePath,
      maxRecords = 10000
    } = options;

    assertNonEmptyString(filePath, "filePath");

    if (
      !Number.isInteger(maxRecords) ||
      maxRecords < 1
    ) {
      throw new RangeError("maxRecords must be a positive integer");
    }

    this.filePath = resolve(filePath);
    this.directory = dirname(this.filePath);
    this.maxRecords = maxRecords;

    mkdirSync(this.directory, {
      recursive: true,
      mode: 0o700
    });

    if (existsSync(this.filePath)) {
      if (!statSync(this.filePath).isFile()) {
        throw new Error("Outbox path must be a regular file");
      }
    } else {
      this.writeState({
        version: VERSION,
        notifications: []
      });
    }

    this.getState();
  }

  readState() {
    let parsed;

    try {
      parsed = JSON.parse(
        readFileSync(this.filePath, "utf8")
      );
    } catch (error) {
      throw new Error(
        "Unable to read notification outbox state",
        { cause: error }
      );
    }

    validateState(parsed);
    return parsed;
  }

  writeState(state) {
    validateState(state);

    const temporaryPath =
      `${this.filePath}.${randomUUID()}.tmp`;

    let descriptor;

    try {
      descriptor = openSync(
        temporaryPath,
        "wx",
        0o600
      );

      writeFileSync(
        descriptor,
        JSON.stringify(state, null, 2),
        "utf8"
      );

      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;

      renameSync(temporaryPath, this.filePath);

      try {
        const directoryDescriptor = openSync(
          this.directory,
          "r"
        );

        try {
          fsyncSync(directoryDescriptor);
        } finally {
          closeSync(directoryDescriptor);
        }
      } catch {
        // Directory fsync is not supported on every platform.
      }
    } catch (error) {
      if (descriptor !== undefined) {
        try {
          closeSync(descriptor);
        } catch {
          // Preserve original error.
        }
      }

      try {
        if (existsSync(temporaryPath)) {
          unlinkSync(temporaryPath);
        }
      } catch {
        // Preserve original error.
      }

      throw new Error(
        "Unable to persist notification outbox state",
        { cause: error }
      );
    }
  }

  getState() {
    return clone(this.readState());
  }

  list(options = {}) {
    const {
      status,
      limit = this.maxRecords
    } = options;

    if (
      status !== undefined &&
      !VALID_STATUSES.has(status)
    ) {
      throw new Error("Invalid notification status filter");
    }

    if (
      !Number.isInteger(limit) ||
      limit < 1
    ) {
      throw new RangeError("limit must be a positive integer");
    }

    let records = this.readState().notifications;

    if (status !== undefined) {
      records = records.filter(
        record => record.status === status
      );
    }

    return clone(
      records
        .slice()
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(0, limit)
    );
  }

  getById(id) {
    assertNonEmptyString(id, "id");

    const record = this.readState()
      .notifications
      .find(item => item.id === id);

    return record ? clone(record) : null;
  }

  enqueue(options = {}) {
    const {
      dedupeKey,
      type,
      payload
    } = options;

    assertNonEmptyString(dedupeKey, "dedupeKey");
    assertNonEmptyString(type, "type");
    validatePayload(payload);

    const state = this.readState();

    const existing = state.notifications.find(
      record => record.dedupeKey === dedupeKey
    );

    if (existing) {
      return {
        created: false,
        notification: clone(existing)
      };
    }

    if (state.notifications.length >= this.maxRecords) {
      throw new Error("Notification outbox capacity reached");
    }

    const now = Date.now();

    const notification = {
      id: randomUUID(),
      dedupeKey,
      type,
      payload: clone(payload),
      status: "pending",
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      lastAttemptAt: null,
      sentAt: null,
      lastError: null
    };

    state.notifications.push(notification);
    this.writeState(state);

    return {
      created: true,
      notification: clone(notification)
    };
  }

  claim(id) {
    assertNonEmptyString(id, "id");

    const state = this.readState();

    const record = state.notifications.find(
      item => item.id === id
    );

    if (!record) {
      throw new Error("Notification not found");
    }

    if (record.status !== "pending") {
      return {
        claimed: false,
        notification: clone(record)
      };
    }

    const now = Date.now();

    record.status = "processing";
    record.attempts += 1;
    record.lastAttemptAt = now;
    record.updatedAt = now;
    record.lastError = null;

    this.writeState(state);

    return {
      claimed: true,
      notification: clone(record)
    };
  }

  markSent(id) {
    assertNonEmptyString(id, "id");

    const state = this.readState();

    const record = state.notifications.find(
      item => item.id === id
    );

    if (!record) {
      throw new Error("Notification not found");
    }

    if (record.status === "sent") {
      return clone(record);
    }

    if (record.status !== "processing") {
      throw new Error(
        "Only processing notifications can be marked sent"
      );
    }

    const now = Date.now();

    record.status = "sent";
    record.sentAt = now;
    record.updatedAt = now;
    record.lastError = null;

    this.writeState(state);
    return clone(record);
  }

  markFailed(id, error) {
    assertNonEmptyString(id, "id");

    const state = this.readState();

    const record = state.notifications.find(
      item => item.id === id
    );

    if (!record) {
      throw new Error("Notification not found");
    }

    if (record.status !== "processing") {
      throw new Error(
        "Only processing notifications can be marked failed"
      );
    }

    const message =
      error instanceof Error
        ? error.message
        : String(error ?? "Unknown notification failure");

    record.status = "failed";
    record.updatedAt = Date.now();
    record.lastError = message.slice(0, 2000);

    this.writeState(state);
    return clone(record);
  }

  retry(id) {
    assertNonEmptyString(id, "id");

    const state = this.readState();

    const record = state.notifications.find(
      item => item.id === id
    );

    if (!record) {
      throw new Error("Notification not found");
    }

    if (record.status !== "failed") {
      throw new Error(
        "Only failed notifications can be retried"
      );
    }

    record.status = "pending";
    record.updatedAt = Date.now();
    record.lastError = null;

    this.writeState(state);
    return clone(record);
  }

  removeSent(options = {}) {
    const { olderThanMs = 0 } = options;

    if (
      !Number.isFinite(olderThanMs) ||
      olderThanMs < 0
    ) {
      throw new RangeError("olderThanMs must be non-negative");
    }

    const cutoff = Date.now() - olderThanMs;
    const state = this.readState();
    const previousCount = state.notifications.length;

    state.notifications = state.notifications.filter(
      record =>
        record.status !== "sent" ||
        record.sentAt > cutoff
    );

    const removed =
      previousCount - state.notifications.length;

    if (removed > 0) {
      this.writeState(state);
    }

    return removed;
  }
}
