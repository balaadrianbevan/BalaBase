/*
 * BALABASE DURABLE FUNCTION JOB STORE
 * Persists invocation metadata and leases; it does not execute user code.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_ERROR_LENGTH = 500;

export class FunctionJobStoreError extends Error {
  constructor(message, code = "FUNCTION_JOB_STORE_ERROR") {
    super(message); this.name = "FunctionJobStoreError"; this.code = code;
  }
}
function validId(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 || /[\\/\\0]/.test(value)) {
    throw new FunctionJobStoreError(`Invalid ${label}.`, "INVALID_FUNCTION_JOB");
  }
  return value.trim();
}
function plainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.getOwnPropertySymbols(value).length) return false;
  return true;
}
function toJob(row) {
  if (!row) return null;
  return {
    id: row.id, projectId: row.project_id, functionId: row.function_id,
    payload: JSON.parse(row.payload_json), status: row.status,
    attempts: row.attempts, maxAttempts: row.max_attempts,
    availableAt: row.available_at, leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at, createdAt: row.created_at,
    updatedAt: row.updated_at, lastError: row.last_error
  };
}
export class SQLiteFunctionJobStore {
  constructor(databasePath = "./data/balabase-function-jobs.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new FunctionJobStoreError("A function job database path is required.", "INVALID_DATABASE_PATH");
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS function_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        function_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','leased','completed','failed','cancelled')),
        attempts INTEGER NOT NULL,
        max_attempts INTEGER NOT NULL,
        available_at INTEGER NOT NULL,
        lease_owner TEXT,
        lease_expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_function_jobs_ready
        ON function_jobs(status, available_at, created_at);
      CREATE INDEX IF NOT EXISTS idx_function_jobs_project
        ON function_jobs(project_id, created_at DESC);
    `);
    this.insert = this.db.prepare(`
      INSERT INTO function_jobs
      (id, project_id, function_id, payload_json, status, attempts, max_attempts,
       available_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?)
    `);
    this.byId = this.db.prepare("SELECT * FROM function_jobs WHERE id = ?");
    this.byProject = this.db.prepare("SELECT * FROM function_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?");
  }

  create({ id = randomUUID(), projectId, functionId, payload = {}, maxAttempts = 3, availableAt = Date.now(), now = Date.now() } = {}) {
    const cleanId = validId(id, "job ID");
    const cleanProject = validId(projectId, "project ID");
    const cleanFunction = validId(functionId, "function ID");
    if (!plainRecord(payload)) throw new FunctionJobStoreError("Function payload must be a plain JSON object.", "INVALID_FUNCTION_PAYLOAD");
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20 ||
        !Number.isSafeInteger(availableAt) || availableAt < 0 ||
        !Number.isSafeInteger(now) || now < 0) {
      throw new FunctionJobStoreError("Invalid job scheduling values.", "INVALID_FUNCTION_JOB");
    }
    let payloadJson;
    try { payloadJson = JSON.stringify(payload); }
    catch { throw new FunctionJobStoreError("Function payload must be JSON serializable.", "INVALID_FUNCTION_PAYLOAD"); }
    if (Buffer.byteLength(payloadJson, "utf8") > MAX_PAYLOAD_BYTES) {
      throw new FunctionJobStoreError("Function payload exceeds 64 KiB.", "FUNCTION_PAYLOAD_TOO_LARGE");
    }
    this.insert.run(cleanId, cleanProject, cleanFunction, payloadJson, maxAttempts, availableAt, now, now);
    return this.get(cleanId);
  }

  get(id) { return toJob(this.byId.get(validId(id, "job ID"))); }

  listForProject(projectId, limit = 100) {
    const cleanProject = validId(projectId, "project ID");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new FunctionJobStoreError("Invalid job list limit.", "INVALID_JOB_LIMIT");
    }
    return this.byProject.all(cleanProject, limit).map(toJob);
  }

  claimNext(workerId, { now = Date.now(), leaseMs = 30_000 } = {}) {
    const worker = validId(workerId, "worker ID");
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300_000) {
      throw new FunctionJobStoreError("Invalid worker lease settings.", "INVALID_JOB_LEASE");
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`
        UPDATE function_jobs
        SET status = 'failed', lease_owner = NULL, lease_expires_at = NULL,
            last_error = COALESCE(last_error, 'Lease expired after final attempt.'), updated_at = ?
        WHERE status = 'leased' AND lease_expires_at <= ? AND attempts >= max_attempts
      `).run(now, now);
      const row = this.db.prepare(`
        SELECT id FROM function_jobs
        WHERE attempts < max_attempts AND (
          (status = 'queued' AND available_at <= ?) OR
          (status = 'leased' AND lease_expires_at <= ?)
        )
        ORDER BY available_at ASC, created_at ASC LIMIT 1
      `).get(now, now);
      if (!row) { this.db.exec("COMMIT"); return null; }
      const updated = this.db.prepare(`
        UPDATE function_jobs
        SET status = 'leased', attempts = attempts + 1, lease_owner = ?,
            lease_expires_at = ?, updated_at = ?
        WHERE id = ? AND attempts < max_attempts AND (
          status = 'queued' OR (status = 'leased' AND lease_expires_at <= ?)
        )
      `).run(worker, now + leaseMs, now, row.id, now);
      if (updated.changes !== 1) throw new FunctionJobStoreError("Job lease could not be acquired.", "JOB_LEASE_CONFLICT");
      const claimed = this.get(row.id);
      this.db.exec("COMMIT");
      return claimed;
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  complete(id, workerId, now = Date.now()) {
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new FunctionJobStoreError("Invalid completion time.", "INVALID_JOB_TIME");
    }
    const result = this.db.prepare(`
      UPDATE function_jobs SET status = 'completed', lease_owner = NULL,
        lease_expires_at = NULL, updated_at = ?
      WHERE id = ? AND status = 'leased' AND lease_owner = ?
        AND lease_expires_at > ?
    `).run(now, validId(id, "job ID"), validId(workerId, "worker ID"), now);
    return result.changes === 1;
  }

  fail(id, workerId, error, { now = Date.now(), retryDelayMs = 1000 } = {}) {
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 86_400_000) {
      throw new FunctionJobStoreError("Invalid retry schedule.", "INVALID_RETRY_SCHEDULE");
    }
    const cleanError = String(error?.message || error || "Function job failed.").slice(0, MAX_ERROR_LENGTH);
    const row = this.db.prepare("SELECT attempts, max_attempts FROM function_jobs WHERE id = ? AND status = 'leased' AND lease_owner = ? AND lease_expires_at > ?")
      .get(validId(id, "job ID"), validId(workerId, "worker ID"), now);
    if (!row) return false;
    const retry = row.attempts < row.max_attempts;
    const result = this.db.prepare(`
      UPDATE function_jobs SET status = ?, available_at = ?, lease_owner = NULL,
        lease_expires_at = NULL, last_error = ?, updated_at = ?
      WHERE id = ? AND status = 'leased' AND lease_owner = ?
    `).run(retry ? "queued" : "failed", now + retryDelayMs, cleanError, now, id, workerId);
    return result.changes === 1;
  }

  cancel(id, now = Date.now()) {
    const result = this.db.prepare(`
      UPDATE function_jobs SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND status = 'queued'
    `).run(now, validId(id, "job ID"));
    return result.changes === 1;
  }

  checkConnection() {
    try { this.db.prepare("SELECT 1").get(); return true; } catch { return false; }
  }
  close() { this.db.close(); }
}
