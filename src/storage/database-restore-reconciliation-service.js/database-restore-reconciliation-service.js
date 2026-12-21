/*
 * BALABASE DATABASE RESTORE RECONCILIATION SERVICE
 * Version: 1.0.0
 *
 * Features:
 * - Explicit unresolved-operation reconciliation
 * - Destination lock enforcement
 * - Evidence-reference requirement
 * - Strict reconciliation outcome validation
 * - Durable terminal journal recording
 * - No automatic database modification
 *
 * Reconciliation records document an operator's
 * verified assessment. They do not perform a restore.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { resolve } from "node:path";

const VALID_OUTCOMES = new Set([
  "restore-completed",
  "restore-not-applied"
]);

export class DatabaseRestoreReconciliationService {
  constructor(options = {}) {
    const { journal, lock } = options;

    if (
      !journal ||
      typeof journal.append !== "function" ||
      typeof journal.getOperation !== "function" ||
      typeof journal.getIncompleteOperations !== "function"
    ) {
      throw new Error("A compatible restore journal is required.");
    }

    if (
      !lock ||
      typeof lock.acquire !== "function" ||
      typeof lock.inspect !== "function"
    ) {
      throw new Error("A compatible restore lock is required.");
    }

    this.journal = journal;
    this.lock = lock;
  }

  reconcile(options = {}) {
    const {
      operationId,
      destinationPath,
      reconciliationStatus,
      evidenceReference,
      confirmManualReview
    } = options;

    if (
      typeof operationId !== "string" ||
      !operationId.trim()
    ) {
      throw new Error("Restore operation ID is required.");
    }

    if (
      typeof destinationPath !== "string" ||
      !destinationPath.trim()
    ) {
      throw new Error("Restore destination is required.");
    }

    if (!VALID_OUTCOMES.has(reconciliationStatus)) {
      throw new Error("Invalid reconciliation outcome.");
    }

    if (
      typeof evidenceReference !== "string" ||
      !evidenceReference.trim()
    ) {
      throw new Error("A non-empty evidence reference is required.");
    }

    if (confirmManualReview !== true) {
      throw new Error(
        "Explicit manual recovery confirmation is required."
      );
    }

    const destination = resolve(destinationPath);

    const operationRecords =
      this.journal.getOperation(operationId);

    if (operationRecords.length === 0) {
      throw new Error("Restore operation was not found.");
    }

    const started = operationRecords.find(
      record => record.state === "started"
    );

    if (!started) {
      throw new Error("Restore operation has no start record.");
    }

    if (
      !started.destinationPath ||
      resolve(started.destinationPath) !== destination
    ) {
      throw new Error(
        "Restore operation does not match the requested destination."
      );
    }

    if (
      operationRecords.some(record =>
        record.state !== "started"
      )
    ) {
      throw new Error(
        "Restore operation already has a terminal journal record."
      );
    }

    const inspection = this.lock.inspect(destination);

    if (inspection.locked) {
      throw new Error(
        inspection.ownerAlive
          ? "An active process holds the destination lock."
          : "A stale destination lock requires separate explicit recovery before reconciliation."
      );
    }

    const lease = this.lock.acquire(destination);

    try {
      /*
       * Re-check the operation after obtaining the lock.
       */
      const currentRecords =
        this.journal.getOperation(operationId);

      if (
        currentRecords.some(record =>
          record.state !== "started"
        )
      ) {
        throw new Error(
          "Restore operation was already reconciled."
        );
      }

      const incomplete =
        this.journal.getIncompleteOperations();

      const stillIncomplete = incomplete.some(record =>
        record.operationId === operationId &&
        record.destinationPath &&
        resolve(record.destinationPath) === destination
      );

      if (!stillIncomplete) {
        throw new Error(
          "Restore operation is no longer unresolved."
        );
      }

      const record = this.journal.append("reconciled", {
        operationId,
        destinationPath: destination,
        backupPath: started.backupPath,
        reconciliationStatus,
        evidenceReference
      });

      return Object.freeze({
        success: true,
        operationId,
        destinationPath: destination,
        reconciliationStatus,
        evidenceReference: evidenceReference.trim(),
        journalSequence: record.sequence
      });
    } finally {
      lease.release();
    }
  }
}
