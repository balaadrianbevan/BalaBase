
/*
 * BALABASE DATABASE BACKUP ALERT STORE
 * Version: 1.0.0
 *
 * Stores bounded alert history using atomic
 * file publication and restrictive permissions.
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

const VALID_SEVERITIES = [
  "critical",
  "warning",
  "info"
];

function validateAlert(alert) {
  if (
    !alert ||
    typeof alert !== "object" ||
    Array.isArray(alert)
  ) {
    throw new TypeError("A valid alert object is required.");
  }

  if (
    typeof alert.type !== "string" ||
    alert.type.trim() === ""
  ) {
    throw new TypeError("Alert type is required.");
  }

  if (!VALID_SEVERITIES.includes(alert.severity)) {
    throw new TypeError("Alert severity is invalid.");
  }

  if (
    typeof alert.message !== "string" ||
    alert.message.trim() === ""
  ) {
    throw new TypeError("Alert message is required.");
  }

  if (
    typeof alert.healthStatus !== "string" ||
    !["healthy", "degraded", "critical"].includes(
      alert.healthStatus
    )
  ) {
    throw new TypeError("Alert health status is invalid.");
  }

  return {
    type: alert.type,
    severity: alert.severity,
    message: alert.message,
    healthStatus: alert.healthStatus
  };
}

export class DatabaseBackupAlertStore {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      options.filePath.trim() === ""
    ) {
      throw new TypeError(
        "filePath must be a non-empty string."
      );
    }

    const maxEntries = options.maxEntries ?? 200;

    if (
      !Number.isSafeInteger(maxEntries) ||
      maxEntries < 1
    ) {
      throw new TypeError(
        "maxEntries must be a positive integer."
      );
    }

    this.filePath = resolve(options.filePath);
    this.maxEntries = maxEntries;
  }

  readStore() {
    if (!existsSync(this.filePath)) {
      return {
        version: STORE_VERSION,
        alerts: []
      };
    }

    const info = lstatSync(this.filePath);

    if (info.isSymbolicLink() || !info.isFile()) {
      throw new Error(
        "Alert store must be a regular, non-symbolic-link file."
      );
    }

    let data;

    try {
      data = JSON.parse(
        readFileSync(this.filePath, "utf8")
      );
    } catch (error) {
      throw new Error(
        `Unable to read alert store: ${error.message}`
      );
    }

    if (
      !data ||
      data.version !== STORE_VERSION ||
      !Array.isArray(data.alerts)
    ) {
      throw new Error(
        "Alert store format is invalid or unsupported."
      );
    }

    return data;
  }

  writeStore(data) {
    const directory = dirname(this.filePath);

    mkdirSync(directory, {
      recursive: true
    });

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
        `${JSON.stringify(data, null, 2)}\n`,
        "utf8"
      );

      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;

      renameSync(
        temporaryPath,
        this.filePath
      );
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
        `Unable to persist alert store: ${error.message}`
      );
    }
  }

  append(alert) {
    const validated = validateAlert(alert);
    const store = this.readStore();

    const record = {
      id: randomUUID(),
      ...validated,
      createdAt: new Date().toISOString()
    };

    store.alerts.push(record);

    if (store.alerts.length > this.maxEntries) {
      store.alerts = store.alerts.slice(
        -this.maxEntries
      );
    }

    this.writeStore(store);

    return { ...record };
  }

  list() {
    return this.readStore().alerts.map(
      alert => ({ ...alert })
    );
  }

  latest() {
    const alerts = this.list();

    return alerts.length > 0
      ? alerts[alerts.length - 1]
      : null;
  }
}
