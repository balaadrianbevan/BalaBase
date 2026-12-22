
/*
 * BALABASE NOTIFICATION WORKER EXECUTION STORE
 * Version: 1.0.0
 *
 * Persistent worker execution records.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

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

    const parsed = JSON.parse(
      readFileSync(this.filePath, "utf8")
    );

    if (!Array.isArray(parsed)) {
      throw new Error("Invalid worker execution store");
    }

    return parsed;
  }

  persist() {
    mkdirSync(dirname(this.filePath), { recursive: true });

    const temporary = `${this.filePath}.${randomUUID()}.tmp`;

    writeFileSync(
      temporary,
      JSON.stringify(this.records),
      { flag: "wx", mode: 0o600 }
    );

    renameSync(temporary, this.filePath);
  }

  start(record) {
    if (
      !record ||
      typeof record.executionId !== "string" ||
      !Number.isFinite(record.startedAt)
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

    this.records[index] = {
      ...this.records[index],
      ...record,
      updatedAt: Date.now()
    };

    this.persist();

    return { ...this.records[index] };
  }

  latest() {
    if (this.records.length === 0) return null;

    return {
      ...this.records[this.records.length - 1]
    };
  }

  list(limit = 100) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError("limit must be a positive integer");
    }

    return this.records.slice(-limit).map(item => ({ ...item }));
  }
}
