
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT LOCK
 * Version: 1.0.0
 *
 * Provides exclusive single-writer coordination for
 * recovery incident state files.
 *
 * Features:
 * - Exclusive lock-file creation
 * - Random ownership token
 * - Process and creation metadata
 * - Ownership-checked release
 * - Read-only lock inspection
 * - No automatic stale-lock takeover
 *
 * Stale locks require explicit operator assessment.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

export class DatabaseRestoreRecoveryIncidentLock {
  constructor(options = {}) {
    const { filePath } = options;

    if (
      typeof filePath !== "string" ||
      filePath.trim().length === 0
    ) {
      throw new TypeError("filePath must be a non-empty string");
    }

    this.filePath = resolve(filePath);
    this.token = null;
  }

  inspect() {
    if (!existsSync(this.filePath)) {
      return {
        exists: false,
        lock: null
      };
    }

    const info = statSync(this.filePath);

    if (!info.isFile()) {
      throw new Error("Lock path is not a regular file");
    }

    let lock;

    try {
      lock = JSON.parse(
        readFileSync(this.filePath, "utf8")
      );
    } catch (error) {
      throw new Error("Lock file is unreadable or invalid", {
        cause: error
      });
    }

    if (
      !lock ||
      typeof lock !== "object" ||
      typeof lock.token !== "string" ||
      typeof lock.pid !== "number" ||
      typeof lock.createdAt !== "number"
    ) {
      throw new Error("Lock file has an invalid structure");
    }

    return {
      exists: true,
      lock: {
        token: lock.token,
        pid: lock.pid,
        createdAt: lock.createdAt
      }
    };
  }

  acquire() {
    if (this.token !== null) {
      throw new Error("This lock instance already owns a lock");
    }

    const token = randomUUID();

    const lock = {
      version: 1,
      token,
      pid: process.pid,
      createdAt: Date.now()
    };

    let descriptor;

    try {
      descriptor = openSync(
        this.filePath,
        "wx",
        0o600
      );

      writeFileSync(
        descriptor,
        JSON.stringify(lock, null, 2),
        "utf8"
      );

      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;

      this.token = token;

      return {
        acquired: true,
        token,
        pid: process.pid,
        createdAt: lock.createdAt
      };
    } catch (error) {
      if (descriptor !== undefined) {
        try {
          closeSync(descriptor);
        } catch {
          // Preserve the original error.
        }
      }

      if (error.code === "EEXIST") {
        return {
          acquired: false,
          reason: "lock-already-exists"
        };
      }

      throw new Error("Unable to acquire incident lock", {
        cause: error
      });
    }
  }

  release() {
    if (this.token === null) {
      return {
        released: false,
        reason: "not-owner"
      };
    }

    const current = this.inspect();

    if (
      !current.exists ||
      current.lock.token !== this.token
    ) {
      this.token = null;

      return {
        released: false,
        reason: "ownership-mismatch"
      };
    }

    unlinkSync(this.filePath);
    this.token = null;

    return {
      released: true
    };
  }

  static assessStaleLock(filePath, options = {}) {
    const {
      minimumAgeMs = 5 * 60 * 1000
    } = options;

    if (
      !Number.isFinite(minimumAgeMs) ||
      minimumAgeMs < 0
    ) {
      throw new RangeError("minimumAgeMs must be non-negative");
    }

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath
    });

    const result = lock.inspect();

    if (!result.exists) {
      return {
        exists: false,
        stale: false,
        reason: "no-lock"
      };
    }

    const ageMs = Math.max(
      0,
      Date.now() - result.lock.createdAt
    );

    return {
      exists: true,
      stale: ageMs >= minimumAgeMs,
      ageMs,
      pid: result.lock.pid,
      reason: ageMs >= minimumAgeMs
        ? "age-threshold-reached-requires-manual-assessment"
        : "lock-within-age-threshold"
    };
  }
}
