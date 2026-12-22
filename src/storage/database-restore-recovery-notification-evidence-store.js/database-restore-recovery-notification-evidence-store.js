/*
 * BALABASE NOTIFICATION EVIDENCE STORE
 * Version: 1.0.0
 *
 * Append-only evidence store protected by an exclusive lock.
 *
 * All writers must use the same lock path.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

export class DatabaseRestoreRecoveryNotificationEvidenceStore {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      options.filePath.trim() === ""
    ) {
      throw new TypeError("filePath is required");
    }

    if (
      typeof options.lockFactory !== "function"
    ) {
      throw new TypeError("lockFactory is required");
    }

    this.filePath = resolve(options.filePath);
    this.lockFactory = options.lockFactory;

    mkdirSync(dirname(this.filePath), {
      recursive: true,
      mode: 0o700
    });
  }

  read() {
    if (!existsSync(this.filePath)) {
      return [];
    }

    const content = readFileSync(this.filePath, "utf8");

    if (!content) {
      return [];
    }

    const lines = content.split("\n");

    if (lines.at(-1) === "") {
      lines.pop();
    }

    return lines.map((line, index) => {
      try {
        const record = JSON.parse(line);

        if (
          !record ||
          typeof record.eventId !== "string" ||
          typeof record.notificationId !== "string" ||
          typeof record.type !== "string"
        ) {
          throw new Error("Invalid evidence structure");
        }

        return record;
      } catch (error) {
        throw new Error(
          `Invalid evidence record at line ${index + 1}`,
          { cause: error }
        );
      }
    });
  }

  append(options = {}) {
    const {
      notificationId,
      type,
      executionId = null,
      details = {}
    } = options;

    if (
      typeof notificationId !== "string" ||
      !notificationId.trim()
    ) {
      throw new TypeError("notificationId is required");
    }

    if (
      typeof type !== "string" ||
      !type.trim()
    ) {
      throw new TypeError("type is required");
    }

    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new TypeError("details must be an object");
    }

    const lock = this.lockFactory();
    const acquired = lock.acquire();

    if (!acquired || acquired.acquired !== true) {
      const error = new Error(
        "Evidence store is locked"
      );

      error.code = "BALABASE_EVIDENCE_STORE_LOCKED";
      throw error;
    }

    let operationError;

    try {
      const record = {
        eventId: randomUUID(),
        notificationId,
        executionId,
        type,
        details: JSON.parse(JSON.stringify(details)),
        timestamp: new Date().toISOString()
      };

      appendFileSync(
        this.filePath,
        `${JSON.stringify(record)}\n`,
        {
          encoding: "utf8",
          flag: "a"
        }
      );

      return record;
    } catch (error) {
      operationError = error;
    } finally {
      try {
        const released = lock.release();

        if (!released || released.released !== true) {
          throw new Error("Evidence lock release failed");
        }
      } catch (releaseError) {
        if (operationError) {
          throw new AggregateError(
            [operationError, releaseError],
            "Evidence write and lock release failed"
          );
        }

        throw releaseError;
      }
    }

    throw operationError;
  }

  list(notificationId) {
    const records = this.read();

    if (notificationId === undefined) {
      return records;
    }

    return records.filter(
      record => record.notificationId === notificationId
    );
  }
}
