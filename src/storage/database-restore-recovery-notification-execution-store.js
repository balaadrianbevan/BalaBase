
/*
 * BALABASE NOTIFICATION WORKER EXECUTION STORE
 * Version: 1.1.0
 *
 * Persistent worker execution records with validated
 * state transitions and durable file replacement.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  openSync,
  fsyncSync,
  closeSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

function validRecord(record) {
  return Boolean(
    record &&
    typeof record === "object" &&
    typeof record.executionId === "string" &&
    record.executionId.length > 0 &&
    Number.isFinite(record.startedAt) &&
    ["running", "completed", "failed", "stopped"].includes(
      record.status
    )
  );
}

export class DatabaseRestoreRecoveryNotificationExecutionStore {
  constructor(options = {}) {
    const { filePath } = options;

    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new TypeError("A valid execution store filePath is required");
    }

    this.filePath = resolve(filePath);
    this.records = this.load();
  }

  load() {
    if (!existsSync(this.filePath)) return [];

    const parsed = JSON.parse(readFileSync(this.filePath, "utf8"));

    if (
      !Array.isArray(parsed) ||
      !parsed.every(validRecord)
    ) {
      throw new Error("Invalid worker execution store");
    }

    return parsed;
  }

  persist() {
    mkdirSync(dirname(this.filePath), { recursive: true });

    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    let descriptor;

    try {
      descriptor = openSync(temporary, "wx", 0o600);

      writeFileSync(
        descriptor,
        JSON.stringify(this.records),
        "utf8"
      );

      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;

      renameSync(temporary, this.filePath);
    } catch (error) {
      if (descriptor !== undefined) {
        try {
          closeSync(descriptor);
        } catch {}
      }

      throw error;
    }
  }

  start(record) {
    if (
      !record ||
      typeof record.executionId !== "string" ||
      record.executionId.trim().length === 0 ||
      !Number.isFinite(record.startedAt) ||
      !Number.isSafeInteger(record.processId) ||
      record.processId < 1
    ) {
      throw new TypeError("Invalid worker execution record");
    }

    if (
      this.records.some(item => item.executionId === record.executionId)
    ) {
      throw new Error("Execution ID already exists");
    }

    const entry = {
      ...record,
      status: "running",
      finishedAt: null,
      updatedAt: Date.now()
    };

    this.records.push(entry);
    this.persist();

    return { ...entry };
  }

  finish(record) {
    if (!record || typeof record.executionId !== "string") {
      throw new TypeError("A valid executionId is required");
    }

    const index = this.records.findIndex(
      item => item.executionId === record.executionId
    );

    if (index < 0) {
      throw new Error("Worker execution was not found");
    }

    if (this.records[index].status !== "running") {
      throw new Error("Worker execution is not running");
    }

    const status = record.status ?? "completed";

    if (!["completed", "failed", "stopped"].includes(status)) {
      throw new TypeError("Invalid terminal execution status");
    }

    this.records[index] = {
      ...this.records[index],
      ...record,
      status,
      finishedAt: record.finishedAt ?? Date.now(),
      updatedAt: Date.now()
    };

    this.persist();

    return { ...this.records[index] };
  }

  getById(executionId) {
    const record = this.records.find(
      item => item.executionId === executionId
    );

    return record ? { ...record } : null;
  }

  latest() {
    return this.records.length
      ? { ...this.records[this.records.length - 1] }
      : null;
  }

  list(limit = 100) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError("limit must be a positive integer");
    }

    return this.records.slice(-limit).map(item => ({ ...item }));
  }
}
