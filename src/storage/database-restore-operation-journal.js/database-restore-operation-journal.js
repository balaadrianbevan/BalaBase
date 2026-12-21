
/*
 * BALABASE DATABASE RESTORE OPERATION JOURNAL
 * Version: 1.0.0
 *
 * Durable append-only restore operation journal.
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
  writeSync,
  constants
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const VALID_STATES = new Set([
  "started",
  "succeeded",
  "failed"
]);

export class DatabaseRestoreOperationJournal {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      !options.filePath.trim()
    ) {
      throw new Error("Journal file path is required.");
    }

    this.filePath = resolve(options.filePath);
    this.sequence = 0;
    this.records = [];

    this.load();
  }

  load() {
    if (!existsSync(this.filePath)) {
      return;
    }

    const content = readFileSync(this.filePath, "utf8");

    if (!content.trim()) {
      return;
    }

    const lines = content.split("\n");

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];

      if (!line.trim()) {
        continue;
      }

      let record;

      try {
        record = JSON.parse(line);
      } catch (error) {
        /*
         * Only an incomplete final line is recoverable.
         * Earlier malformed entries indicate corruption.
         */
        const isFinalLine = index === lines.length - 1;

        if (isFinalLine) {
          break;
        }

        throw new Error(
          `Restore journal corruption at line ${index + 1}.`,
          { cause: error }
        );
      }

      this.validateRecord(record);

      this.records.push(record);
      this.sequence = Math.max(
        this.sequence,
        record.sequence
      );
    }
  }

  validateRecord(record) {
    if (
      !record ||
      typeof record !== "object" ||
      !Number.isSafeInteger(record.sequence) ||
      record.sequence < 1 ||
      typeof record.operationId !== "string" ||
      !VALID_STATES.has(record.state) ||
      typeof record.timestamp !== "string"
    ) {
      throw new Error("Invalid restore journal record.");
    }
  }

  append(state, details = {}) {
    if (!VALID_STATES.has(state)) {
      throw new Error("Invalid restore operation state.");
    }

    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new Error("Journal details must be an object.");
    }

    const previous = details.operationId
      ? this.records.find(
          record => record.operationId === details.operationId
        )
      : null;

    const operationId =
      details.operationId || randomUUID();

    if (state !== "started" && !previous) {
      throw new Error(
        "A restore operation must be started before it can finish."
      );
    }

    if (state === "started" && previous) {
      throw new Error(
        "Restore operation has already been started."
      );
    }

    const record = {
      sequence: this.sequence + 1,
      operationId,
      state,
      timestamp: new Date().toISOString(),
      destinationPath:
        details.destinationPath ?? null,
      backupPath:
        details.backupPath ?? null,
      error:
        state === "failed"
          ? String(details.error ?? "Unknown restore failure")
          : null
    };

    const directory = dirname(this.filePath);

    mkdirSync(directory, {
      recursive: true
    });

    const descriptor = openSync(
      this.filePath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_APPEND,
      0o600
    );

    try {
      const line = `${JSON.stringify(record)}\n`;

      writeSync(descriptor, line, null, "utf8");
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }

    this.sequence = record.sequence;
    this.records.push(record);

    return Object.freeze({ ...record });
  }

  getOperation(operationId) {
    return this.records.filter(
      record => record.operationId === operationId
    );
  }

  list() {
    return this.records.map(
      record => Object.freeze({ ...record })
    );
  }

  getIncompleteOperations() {
    const latest = new Map();

    for (const record of this.records) {
      latest.set(record.operationId, record);
    }

    return [...latest.values()]
      .filter(record => record.state === "started")
      .map(record => Object.freeze({ ...record }));
  }
}
