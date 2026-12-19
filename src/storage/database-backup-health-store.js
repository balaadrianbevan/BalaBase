/*
 * BALABASE DATABASE BACKUP HEALTH STORE
 * Version: 1.0.0
 *
 * Persists backup health snapshots using
 * atomic file publication and bounded history.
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

function validateSnapshot(snapshot) {
  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    !["healthy", "degraded", "critical"].includes(
      snapshot.status
    )
  ) {
    throw new TypeError(
      "A valid health snapshot status is required."
    );
  }

  if (
    typeof snapshot.checkedAt !== "string" ||
    !Number.isFinite(new Date(snapshot.checkedAt).getTime())
  ) {
    throw new TypeError(
      "A valid snapshot checkedAt date is required."
    );
  }

  if (
    !Array.isArray(snapshot.checks) ||
    !Number.isInteger(snapshot.backupCount) ||
    snapshot.backupCount < 0 ||
    !Number.isInteger(snapshot.verifiedCount) ||
    snapshot.verifiedCount < 0 ||
    !Number.isInteger(snapshot.failedCount) ||
    snapshot.failedCount < 0
  ) {
    throw new TypeError(
      "Snapshot counters or checks are invalid."
    );
  }

  if (
    snapshot.verifiedCount + snapshot.failedCount !==
    snapshot.checks.length
  ) {
    throw new TypeError(
      "Snapshot check totals do not match."
    );
  }

  return JSON.parse(JSON.stringify(snapshot));
}

export class DatabaseBackupHealthStore {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      options.filePath.trim() === ""
    ) {
      throw new TypeError(
        "filePath must be a non-empty string."
      );
    }

    const maxEntries = options.maxEntries ?? 100;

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
        snapshots: []
      };
    }

    const info = lstatSync(this.filePath);

    if (info.isSymbolicLink() || !info.isFile()) {
      throw new Error(
        "Health store must be a regular, non-symbolic-link file."
      );
    }

    let data;

    try {
      data = JSON.parse(
        readFileSync(this.filePath, "utf8")
      );
    } catch (error) {
      throw new Error(
        `Unable to read health store: ${error.message}`
      );
    }

    if (
      !data ||
      data.version !== STORE_VERSION ||
      !Array.isArray(data.snapshots)
    ) {
      throw new Error(
        "Health store format is invalid or unsupported."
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
        `Unable to persist health store: ${error.message}`
      );
    }
  }

  append(snapshot) {
    const validated = validateSnapshot(snapshot);
    const store = this.readStore();

    const record = {
      id: randomUUID(),
      ...validated,
      storedAt: new Date().toISOString()
    };

    store.snapshots.push(record);

    store.snapshots.sort(
      (a, b) =>
        new Date(a.checkedAt) - new Date(b.checkedAt)
    );

    if (store.snapshots.length > this.maxEntries) {
      store.snapshots = store.snapshots.slice(
        -this.maxEntries
      );
    }

    this.writeStore(store);

    return { ...record };
  }

  list() {
    return this.readStore().snapshots.map(
      snapshot => ({ ...snapshot })
    );
  }

  latest() {
    const snapshots = this.list();

    return snapshots.length > 0
      ? snapshots[snapshots.length - 1]
      : null;
  }
}
