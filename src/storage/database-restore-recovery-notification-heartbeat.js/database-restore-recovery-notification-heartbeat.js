
/*
 * BALABASE NOTIFICATION WORKER HEARTBEAT
 * Version: 1.1.0
 *
 * Persistent heartbeat observations with optional
 * cross-process file coordination.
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

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js";

export class DatabaseRestoreRecoveryNotificationHeartbeat {
  constructor(options = {}) {
    const {
      staleAfterMs = 60_000,
      clock = Date.now,
      filePath = null,
      lockFilePath = null
    } = options;

    if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs < 1) {
      throw new RangeError("staleAfterMs must be positive");
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    if (
      filePath !== null &&
      (typeof filePath !== "string" || !filePath.trim())
    ) {
      throw new TypeError("filePath must be a non-empty string");
    }

    this.staleAfterMs = staleAfterMs;
    this.clock = clock;
    this.filePath = filePath ? resolve(filePath) : null;
    this.lockFilePath = lockFilePath
      ? resolve(lockFilePath)
      : null;

    this.current = this.load();
  }

  load() {
    if (!this.filePath || !existsSync(this.filePath)) {
      return null;
    }

    const parsed = JSON.parse(
      readFileSync(this.filePath, "utf8")
    );

    if (
      !parsed ||
      typeof parsed.executionId !== "string" ||
      !Number.isFinite(parsed.timestamp)
    ) {
      throw new Error("Invalid persisted heartbeat");
    }

    return parsed;
  }

  withLock(operation) {
    if (!this.lockFilePath) return operation();

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath: this.lockFilePath
    });

    const acquired = lock.acquire();

    if (!acquired.acquired) {
      throw new Error("Heartbeat coordination lock is unavailable");
    }

    try {
      return operation();
    } finally {
      const released = lock.release();

      if (!released.released) {
        throw new Error("Heartbeat lock ownership was lost");
      }
    }
  }

  persist() {
    if (!this.filePath) return;

    mkdirSync(dirname(this.filePath), { recursive: true });

    const temporary = `${this.filePath}.${randomUUID()}.tmp`;

    writeFileSync(
      temporary,
      JSON.stringify(this.current),
      { flag: "wx", mode: 0o600 }
    );

    renameSync(temporary, this.filePath);
  }

  touch(options = {}) {
    const { executionId, timestamp = this.clock() } = options;

    if (
      typeof executionId !== "string" ||
      executionId.trim().length === 0
    ) {
      throw new TypeError("executionId is required");
    }

    if (!Number.isFinite(timestamp)) {
      throw new TypeError("timestamp must be finite");
    }

    return this.withLock(() => {
      if (this.filePath) this.current = this.load();

      if (
        this.current &&
        this.current.executionId !== executionId
      ) {
        throw new Error("Another worker execution owns this heartbeat");
      }

      this.current = {
        executionId,
        timestamp,
        updatedAt: this.clock()
      };

      this.persist();

      return { ...this.current };
    });
  }

  clear(executionId) {
    return this.withLock(() => {
      if (this.filePath) this.current = this.load();

      if (
        !this.current ||
        this.current.executionId !== executionId
      ) {
        return false;
      }

      this.current = null;

      if (this.filePath) {
        mkdirSync(dirname(this.filePath), { recursive: true });
        writeFileSync(this.filePath, "null", { mode: 0o600 });
      }

      return true;
    });
  }

  inspect() {
    if (this.filePath) this.current = this.load();

    if (!this.current) {
      return {
        present: false,
        stale: true,
        ageMs: null
      };
    }

    const ageMs = Math.max(
      0,
      this.clock() - this.current.timestamp
    );

    return {
      present: true,
      executionId: this.current.executionId,
      timestamp: this.current.timestamp,
      ageMs,
      stale: ageMs > this.staleAfterMs
    };
  }
}
