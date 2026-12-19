
/*
 * BALABASE DATABASE BACKUP NOTIFICATION QUEUE
 * Version: 1.0.0
 *
 * Durable notification queue with atomic persistence,
 * bounded history and delivery-state tracking.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const STORE_VERSION = 1;
const STATUSES = ["pending", "delivered", "failed"];
const SEVERITIES = ["critical", "warning", "info"];

function validateNotification(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new TypeError("A notification object is required.");
  }

  if (
    typeof value.type !== "string" ||
    !value.type.trim()
  ) {
    throw new TypeError("Notification type is required.");
  }

  if (!SEVERITIES.includes(value.severity)) {
    throw new TypeError("Notification severity is invalid.");
  }

  if (
    typeof value.message !== "string" ||
    !value.message.trim()
  ) {
    throw new TypeError("Notification message is required.");
  }

  let copy;

  try {
    copy = JSON.parse(JSON.stringify(value));
  } catch {
    throw new TypeError("Notification must be JSON serializable.");
  }

  return copy;
}

function validateTime(now) {
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new TypeError("Timestamp must be a non-negative safe integer.");
  }
}

function validateId(id) {
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError("A notification ID is required.");
  }
}

function clone(record) {
  return JSON.parse(JSON.stringify(record));
}

export class DatabaseBackupNotificationQueue {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      !options.filePath.trim()
    ) {
      throw new TypeError("filePath must be a non-empty string.");
    }

    this.filePath = resolve(options.filePath);
    this.maxEntries = options.maxEntries ?? 1000;

    if (
      !Number.isSafeInteger(this.maxEntries) ||
      this.maxEntries < 1
    ) {
      throw new TypeError("maxEntries must be a positive integer.");
    }
  }

  readStore() {
    if (!existsSync(this.filePath)) {
      return {
        version: STORE_VERSION,
        notifications: []
      };
    }

    const info = lstatSync(this.filePath);

    if (info.isSymbolicLink() || !info.isFile()) {
      throw new Error("Notification queue must be a regular file.");
    }

    let data;

    try {
      data = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch (error) {
      throw new Error(`Unable to read notification queue: ${error.message}`);
    }

    if (
      !data ||
      data.version !== STORE_VERSION ||
      !Array.isArray(data.notifications)
    ) {
      throw new Error("Notification queue format is invalid.");
    }

    for (const item of data.notifications) {
      if (
        !item ||
        typeof item.id !== "string" ||
        !STATUSES.includes(item.status) ||
        !Number.isSafeInteger(item.attempts) ||
        item.attempts < 0 ||
        !Number.isSafeInteger(item.nextAttemptAt) ||
        item.nextAttemptAt < 0
      ) {
        throw new Error("Notification queue contains an invalid record.");
      }

      validateNotification(item.notification);
    }

    return data;
  }

  writeStore(data) {
    const directory = dirname(this.filePath);

    mkdirSync(directory, { recursive: true });

    const temporaryPath =
      `${this.filePath}.${randomUUID()}.tmp`;

    let descriptor;

    try {
      descriptor = openSync(temporaryPath, "wx", 0o600);

      writeFileSync(
        descriptor,
        `${JSON.stringify(data, null, 2)}\n`,
        "utf8"
      );

      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;

      renameSync(temporaryPath, this.filePath);
    } catch (error) {
      if (descriptor !== undefined) {
        try {
          closeSync(descriptor);
        } catch {}
      }

      try {
        unlinkSync(temporaryPath);
      } catch {}

      throw new Error(
        `Unable to persist notification queue: ${error.message}`
      );
    }
  }

  enqueue(notification, now = Date.now()) {
    validateTime(now);

    const validated = validateNotification(notification);
    const store = this.readStore();

    if (store.notifications.length >= this.maxEntries) {
      const removable = store.notifications.findIndex(
        item => item.status === "delivered" || item.status === "failed"
      );

      if (removable === -1) {
        throw new Error("Notification queue is full.");
      }

      store.notifications.splice(removable, 1);
    }

    const record = {
      id: randomUUID(),
      notification: validated,
      status: "pending",
      attempts: 0,
      nextAttemptAt: now,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      lastError: null
    };

    store.notifications.push(record);
    this.writeStore(store);

    return clone(record);
  }

  get(id) {
    validateId(id);

    const record = this.readStore().notifications.find(
      item => item.id === id
    );

    return record ? clone(record) : null;
  }

  list(options = {}) {
    const status = options.status;

    if (
      status !== undefined &&
      !STATUSES.includes(status)
    ) {
      throw new TypeError("Notification status is invalid.");
    }

    return this.readStore().notifications
      .filter(item => !status || item.status === status)
      .map(clone);
  }

  update(id, updater) {
    validateId(id);

    const store = this.readStore();
    const index = store.notifications.findIndex(
      item => item.id === id
    );

    if (index === -1) {
      throw new Error("Notification was not found.");
    }

    const updated = updater(store.notifications[index]);

    store.notifications[index] = updated;
    this.writeStore(store);

    return clone(updated);
  }

  markDelivered(id, now = Date.now()) {
    validateTime(now);

    return this.update(id, record => {
      if (record.status !== "pending") {
        throw new Error("Only pending notifications can be delivered.");
      }

      return {
        ...record,
        status: "delivered",
        updatedAt: new Date(now).toISOString(),
        lastError: null
      };
    });
  }

  scheduleRetry(id, options = {}, now = Date.now()) {
    validateTime(now);
    validateTime(options.nextAttemptAt);

    if (options.nextAttemptAt < now) {
      throw new TypeError("Retry time cannot be earlier than now.");
    }

    if (
      typeof options.error !== "string" ||
      !options.error.trim()
    ) {
      throw new TypeError("A retry error description is required.");
    }

    return this.update(id, record => {
      if (record.status !== "pending") {
        throw new Error("Only pending notifications can be retried.");
      }

      return {
        ...record,
        attempts: record.attempts + 1,
        nextAttemptAt: options.nextAttemptAt,
        updatedAt: new Date(now).toISOString(),
        lastError: options.error.slice(0, 1000)
      };
    });
  }

  markFailed(id, error, now = Date.now()) {
    validateTime(now);

    if (typeof error !== "string" || !error.trim()) {
      throw new TypeError("A failure description is required.");
    }

    return this.update(id, record => {
      if (record.status !== "pending") {
        throw new Error("Only pending notifications can fail.");
      }

      return {
        ...record,
        status: "failed",
        attempts: record.attempts + 1,
        updatedAt: new Date(now).toISOString(),
        lastError: error.slice(0, 1000)
      };
    });
  }
}
