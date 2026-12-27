/*
 * BALABASE DATABASE RESTORE OPERATION JOURNAL
 * Version: 1.2.0
 *
 * Features:
 * - Durable append-only operation records
 * - Interrupted final-line recovery
 * - Strict operation state validation
 * - Sequential record numbering
 * - Explicit recovery reconciliation
 * - Evidence-backed reconciliation records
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
  ftruncateSync,
  writeSync,
  constants
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const VALID_STATES = new Set([
  "started",
  "succeeded",
  "failed",
  "reconciled"
]);

const VALID_RECONCILIATION_STATUSES = new Set([
  "restore-completed",
  "restore-not-applied"
]);

export class DatabaseRestoreOperationJournal {
  constructor(options = {}) {
    if (
      !options ||
      typeof options.filePath !== "string" ||
      !options.filePath.trim()
    ) {
      throw new Error("Journal file path is required.");
    }

    this.filePath = resolve(options.filePath);
    this.sequence = 0;
    this.records = [];
    this.operations = new Map();

    this.load();
  }

  load() {
    if (!existsSync(this.filePath)) {
      return;
    }

    const content = readFileSync(this.filePath);

    if (content.length === 0) {
      return;
    }

    const lastNewline = content.lastIndexOf(0x0a);

    if (lastNewline !== content.length - 1) {
      const descriptor = openSync(this.filePath, "r+");

      try {
        ftruncateSync(descriptor, lastNewline + 1);
        fsyncSync(descriptor);
      } finally {
        closeSync(descriptor);
      }
    }

    const completeContent = readFileSync(
      this.filePath,
      "utf8"
    );

    for (const [index, line] of completeContent
      .split("\n")
      .entries()) {
      if (!line.trim()) {
        continue;
      }

      let record;

      try {
        record = JSON.parse(line);
      } catch (error) {
        throw new Error(
          `Restore journal corruption at line ${index + 1}.`,
          { cause: error }
        );
      }

      this.validateRecord(record);
      this.validateTransition(record);

      if (record.sequence <= this.sequence) {
        throw new Error(
          "Restore journal sequence is not strictly increasing."
        );
      }

      this.sequence = record.sequence;
      this.records.push(record);

      const previous = this.operations.get(
        record.operationId
      );

      if (record.state === "started") {
        this.operations.set(record.operationId, {
          started: record,
          terminal: null
        });
      } else {
        this.operations.set(record.operationId, {
          started: previous.started,
          terminal: record
        });
      }
    }
  }

  validateRecord(record) {
    if (
      !record ||
      typeof record !== "object" ||
      Array.isArray(record) ||
      !Number.isSafeInteger(record.sequence) ||
      record.sequence < 1 ||
      typeof record.operationId !== "string" ||
      !record.operationId.trim() ||
      !VALID_STATES.has(record.state) ||
      typeof record.timestamp !== "string"
    ) {
      throw new Error("Invalid restore journal record.");
    }

    if (
      Object.hasOwn(record, "authorizationId") &&
      (
        typeof record.authorizationId !== "string" ||
        !record.authorizationId.trim()
      )
    ) {
      throw new Error("Invalid restore authorization reference.");
    }

    if (record.state === "reconciled") {
      if (
        !VALID_RECONCILIATION_STATUSES.has(
          record.reconciliationStatus
        ) ||
        typeof record.evidenceReference !== "string" ||
        !record.evidenceReference.trim()
      ) {
        throw new Error(
          "Invalid restore reconciliation record."
        );
      }
    }
  }

  validateTransition(record) {
    const previous = this.operations.get(
      record.operationId
    );

    if (record.state === "started") {
      if (previous) {
        throw new Error(
          "Restore operation was started more than once."
        );
      }

      return;
    }

    if (!previous?.started || previous.terminal) {
      throw new Error(
        "Invalid restore operation state transition."
      );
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

    if (state === "reconciled") {
      if (
        !VALID_RECONCILIATION_STATUSES.has(
          details.reconciliationStatus
        )
      ) {
        throw new Error(
          "Invalid reconciliation status."
        );
      }

      if (
        typeof details.evidenceReference !== "string" ||
        !details.evidenceReference.trim()
      ) {
        throw new Error(
          "Reconciliation evidence reference is required."
        );
      }
    }

    if (
      details.authorizationId !== undefined &&
      (
        typeof details.authorizationId !== "string" ||
        !details.authorizationId.trim()
      )
    ) {
      throw new Error("Invalid restore authorization reference.");
    }

    const operationId =
      details.operationId || randomUUID();

    const previous = this.operations.get(operationId);

    if (state === "started" && previous) {
      throw new Error(
        "Restore operation has already been started."
      );
    }

    if (
      state !== "started" &&
      (!previous?.started || previous.terminal)
    ) {
      throw new Error(
        "Operation must be started and unfinished."
      );
    }

    const record = {
      sequence: this.sequence + 1,
      operationId,
      state,
      timestamp: new Date().toISOString(),
      ...(details.authorizationId !== undefined
        ? { authorizationId: details.authorizationId }
        : {}),
      destinationPath: details.destinationPath ?? null,
      backupPath: details.backupPath ?? null,
      error: state === "failed"
        ? String(details.error ?? "Unknown restore failure")
        : null,
      reconciliationStatus:
        state === "reconciled"
          ? details.reconciliationStatus
          : null,
      evidenceReference:
        state === "reconciled"
          ? details.evidenceReference.trim()
          : null
    };

    mkdirSync(dirname(this.filePath), {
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
      const buffer = Buffer.from(
        `${JSON.stringify(record)}\n`,
        "utf8"
      );

      let offset = 0;

      while (offset < buffer.length) {
        const written = writeSync(
          descriptor,
          buffer,
          offset,
          buffer.length - offset
        );

        if (written <= 0) {
          throw new Error(
            "Unable to complete restore journal write."
          );
        }

        offset += written;
      }

      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }

    this.sequence = record.sequence;
    this.records.push(record);

    if (state === "started") {
      this.operations.set(operationId, {
        started: record,
        terminal: null
      });
    } else {
      this.operations.set(operationId, {
        ...previous,
        terminal: record
      });
    }

    return Object.freeze({ ...record });
  }

  getOperation(operationId) {
    return this.records
      .filter(record => record.operationId === operationId)
      .map(record => Object.freeze({ ...record }));
  }

  list() {
    return this.records.map(
      record => Object.freeze({ ...record })
    );
  }

  getIncompleteOperations() {
    return [...this.operations.values()]
      .filter(operation =>
        operation.started && !operation.terminal
      )
      .map(operation =>
        Object.freeze({ ...operation.started })
      );
  }
}
