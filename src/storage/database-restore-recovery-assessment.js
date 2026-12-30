/*
 * BALABASE DATABASE RESTORE RECOVERY ASSESSMENT
 * Version: 1.0.0
 *
 * Features:
 * - Read-only interrupted restore assessment
 * - Unresolved operation detection
 * - Destination lock inspection
 * - Malformed lock reporting
 * - Recovery recommendation classification
 *
 * This module does not modify database files,
 * journal records or lock files.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { resolve } from "node:path";

const VALID_STATUSES = new Set([
  "clear",
  "unresolved-restore",
  "destination-locked",
  "manual-review-required"
]);

export class DatabaseRestoreRecoveryAssessment {
  constructor(options = {}) {
    const { journal, lock } = options;

    if (
      !journal ||
      typeof journal.list !== "function" ||
      typeof journal.getIncompleteOperations !== "function"
    ) {
      throw new Error("A compatible restore journal is required.");
    }

    if (
      !lock ||
      typeof lock.inspect !== "function"
    ) {
      throw new Error("A compatible restore lock is required.");
    }

    this.journal = journal;
    this.lock = lock;
  }

  assess(destinationPath) {
    if (
      typeof destinationPath !== "string" ||
      !destinationPath.trim()
    ) {
      throw new Error("Restore destination is required.");
    }

    const destination = resolve(destinationPath);

    const records = this.journal.list();

    const destinationRecords = records.filter(record =>
      record.destinationPath &&
      resolve(record.destinationPath) === destination
    );

    const incompleteOperations =
      this.journal.getIncompleteOperations().filter(record =>
        record.destinationPath &&
        resolve(record.destinationPath) === destination
      );

    let lockInspection;

    try {
      lockInspection = this.lock.inspect(destination);
    } catch (error) {
      return this.createReport({
        destinationPath: destination,
        status: "manual-review-required",
        records: destinationRecords,
        incompleteOperations,
        lock: null,
        reason: error.message
      });
    }

    let status = "clear";
    let reason = "No unresolved restore operation was detected.";

    if (lockInspection.locked) {
      status = "destination-locked";
      reason = lockInspection.ownerAlive
        ? "The destination lock owner may still be active."
        : "A lock exists whose owner appears unavailable. Explicit stale-lock review is required.";
    } else if (incompleteOperations.length > 0) {
      status = "unresolved-restore";
      reason = "An earlier restore operation has no terminal journal record.";
    }

    return this.createReport({
      destinationPath: destination,
      status,
      records: destinationRecords,
      incompleteOperations,
      lock: lockInspection,
      reason
    });
  }

  createReport(data) {
    if (!VALID_STATUSES.has(data.status)) {
      throw new Error("Invalid recovery assessment status.");
    }

    return Object.freeze({
      destinationPath: data.destinationPath,
      status: data.status,
      reason: data.reason,
      recordCount: data.records.length,
      incompleteCount: data.incompleteOperations.length,
      incompleteOperations: Object.freeze(
        data.incompleteOperations.map(record =>
          Object.freeze({ ...record })
        )
      ),
      lock: data.lock
        ? Object.freeze({
            locked: data.lock.locked,
            ownerAlive: data.lock.ownerAlive,
            owner: data.lock.owner
              ? Object.freeze({ ...data.lock.owner })
              : null
          })
        : null,
      assessedAt: new Date().toISOString()
    });
  }
}
