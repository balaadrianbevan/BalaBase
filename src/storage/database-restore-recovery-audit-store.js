
/*
 * BALABASE DATABASE RESTORE RECOVERY AUDIT STORE
 * Version: 1.0.0
 *
 * Append-only, hash-chained recovery audit records.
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

import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";

export class DatabaseRestoreRecoveryAuditStore {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      options.filePath.trim() === ""
    ) {
      throw new TypeError("filePath is required");
    }

    this.filePath = resolve(options.filePath);
  }

  hashRecord(record) {
    return createHash("sha256")
      .update(JSON.stringify(record))
      .digest("hex");
  }

  readRecords() {
    if (!existsSync(this.filePath)) {
      return [];
    }

    const content = readFileSync(this.filePath, "utf8");

    if (content.length === 0) {
      return [];
    }

    const lines = content.split("\n");

    if (lines.at(-1) === "") {
      lines.pop();
    }

    return lines.map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(
          `Invalid audit record at line ${index + 1}`
        );
      }
    });
  }

  verify() {
    const records = this.readRecords();
    let previousHash = null;

    for (const record of records) {
      if (
        !record ||
        typeof record !== "object" ||
        typeof record.hash !== "string"
      ) {
        return {
          valid: false,
          records: records.length,
          reason: "Invalid audit record structure"
        };
      }

      const {
        hash,
        ...recordWithoutHash
      } = record;

      if (record.previousHash !== previousHash) {
        return {
          valid: false,
          records: records.length,
          reason: "Audit hash chain mismatch"
        };
      }

      if (this.hashRecord(recordWithoutHash) !== hash) {
        return {
          valid: false,
          records: records.length,
          reason: "Audit record fingerprint mismatch"
        };
      }

      previousHash = hash;
    }

    return {
      valid: true,
      records: records.length,
      lastHash: previousHash
    };
  }

  append(options = {}) {
    const {
      eventType,
      operationId,
      outcome,
      evidenceReference = null,
      details = {}
    } = options;

    if (
      typeof eventType !== "string" ||
      eventType.trim() === ""
    ) {
      throw new TypeError("eventType is required");
    }

    if (
      typeof operationId !== "string" ||
      operationId.trim() === ""
    ) {
      throw new TypeError("operationId is required");
    }

    if (
      typeof outcome !== "string" ||
      outcome.trim() === ""
    ) {
      throw new TypeError("outcome is required");
    }

    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new TypeError("details must be an object");
    }

    const verification = this.verify();

    if (!verification.valid) {
      throw new Error(
        `Audit store integrity failure: ${verification.reason}`
      );
    }

    const record = {
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      eventType,
      operationId,
      outcome,
      evidenceReference,
      details,
      previousHash: verification.lastHash
    };

    const hash = this.hashRecord(record);

    const completeRecord = {
      ...record,
      hash
    };

    mkdirSync(dirname(this.filePath), {
      recursive: true
    });

    appendFileSync(
      this.filePath,
      `${JSON.stringify(completeRecord)}\n`,
      {
        encoding: "utf8",
        flag: "a"
      }
    );

    return completeRecord;
  }

  list() {
    return this.readRecords();
  }
}
