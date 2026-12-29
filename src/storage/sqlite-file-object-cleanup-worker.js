/*
 * BALABASE SQLITE FILE OBJECT CLEANUP WORKER
 * Version: 1.0.0
 *
 * Drains the durable delete outbox written atomically with file metadata,
 * quota usage, and the committed-write event ledger.
 *
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";

export class SQLiteFileObjectCleanupWorker {
  constructor({
    database,
    deleteStoredObject,
    pollIntervalMs = 5000,
    leaseMs = 30000,
    batchSize = 10,
    onError = null
  } = {}) {
    if (!database || typeof database.exec !== "function" ||
        typeof database.prepare !== "function") {
      throw new TypeError("A connected SQLite database is required.");
    }
    if (typeof deleteStoredObject !== "function") {
      throw new TypeError("A stored-object deletion function is required.");
    }
    if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 250 ||
        !Number.isSafeInteger(leaseMs) || leaseMs < 1000 ||
        !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
      throw new RangeError("Invalid SQLite file cleanup worker limits.");
    }

    this.database = database;
    this.deleteStoredObject = deleteStoredObject;
    this.pollIntervalMs = pollIntervalMs;
    this.leaseMs = leaseMs;
    this.batchSize = batchSize;
    this.onError = typeof onError === "function" ? onError : () => {};
    this.watermark = new SQLiteCommittedWriteWatermark(database);
    this.timer = null;
    this.running = false;
    this.closed = false;
  }

  claimNext() {
    const now = new Date().toISOString();
    const leaseUntil = new Date(Date.now() + this.leaseMs).toISOString();
    const leaseToken = randomUUID();

    this.database.exec("BEGIN IMMEDIATE");
    try {
      const job = this.database.prepare(`
        SELECT id, operation_id, stored_name, attempts
        FROM file_object_cleanup_outbox
        WHERE (status = 'pending' AND available_at <= ?)
           OR (status = 'processing' AND lease_until <= ?)
        ORDER BY created_at, id
        LIMIT 1
      `).get(now, now);

      if (!job) {
        this.database.exec("COMMIT");
        return null;
      }

      const claimed = this.database.prepare(`
        UPDATE file_object_cleanup_outbox
        SET status = 'processing',
            attempts = attempts + 1,
            lease_until = ?,
            lease_token = ?
        WHERE id = ?
          AND ((status = 'pending' AND available_at <= ?)
            OR (status = 'processing' AND lease_until <= ?))
      `).run(leaseUntil, leaseToken, job.id, now, now);

      if (Number(claimed.changes) !== 1) {
        this.database.exec("ROLLBACK");
        return null;
      }

      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");
      return { ...job, leaseToken, attempts: Number(job.attempts) + 1 };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  finishJob(job) {
    const now = new Date().toISOString();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const completed = this.database.prepare(`
        UPDATE file_object_cleanup_outbox
        SET status = 'completed',
            lease_until = NULL,
            lease_token = NULL,
            last_error = NULL,
            completed_at = ?
        WHERE id = ? AND status = 'processing' AND lease_token = ?
      `).run(now, job.id, job.leaseToken);

      if (Number(completed.changes) !== 1) {
        throw new Error("File cleanup lease was lost before completion.");
      }

      const operation = this.database.prepare(`
        UPDATE file_storage_operations
        SET status = 'deleted', updated_at = ?
        WHERE operation_id = ? AND operation_type = 'delete'
          AND status = 'pending_delete'
      `).run(now, job.operation_id);

      if (Number(operation.changes) !== 1) {
        throw new Error("File delete operation ledger could not be completed.");
      }

      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");
      return true;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  retryJob(job, error) {
    const attempts = Math.max(1, Number(job.attempts) || 1);
    const delayMs = Math.min(60 * 60 * 1000, 1000 * (2 ** Math.min(attempts, 10)));
    const now = new Date().toISOString();
    const availableAt = new Date(Date.now() + delayMs).toISOString();
    const message = String(error?.message || "Remote object deletion failed.").slice(0, 500);

    this.database.exec("BEGIN IMMEDIATE");
    try {
      const retried = this.database.prepare(`
        UPDATE file_object_cleanup_outbox
        SET status = 'pending',
            available_at = ?,
            lease_until = NULL,
            lease_token = NULL,
            last_error = ?
        WHERE id = ? AND status = 'processing' AND lease_token = ?
      `).run(availableAt, message, job.id, job.leaseToken);

      if (Number(retried.changes) !== 1) {
        throw new Error("File cleanup lease was lost before retry scheduling.");
      }
      this.watermark.recordCommittedWrite({ transactionId: randomUUID() });
      this.database.exec("COMMIT");
      return true;
    } catch (rollbackError) {
      this.database.exec("ROLLBACK");
      throw rollbackError;
    }
  }

  async processBatch() {
    if (this.closed) throw new Error("File cleanup worker is closed.");
    let processed = 0;
    let completed = 0;
    let retried = 0;

    while (processed < this.batchSize) {
      const job = this.claimNext();
      if (!job) break;
      processed++;
      try {
        await this.deleteStoredObject(job.stored_name);
        this.finishJob(job);
        completed++;
      } catch (error) {
        this.retryJob(job, error);
        retried++;
        this.onError(error);
      }
    }

    return Object.freeze({ processed, completed, retried });
  }

  start() {
    if (this.closed) throw new Error("File cleanup worker is closed.");
    if (this.timer) return false;

    this.timer = setInterval(() => {
      if (this.running || this.closed) return;
      this.running = true;
      this.processBatch()
        .catch(error => this.onError(error))
        .finally(() => { this.running = false; });
    }, this.pollIntervalMs);
    this.timer.unref?.();
    return true;
  }

  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
