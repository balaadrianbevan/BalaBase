/*
 * BALABASE SQLITE FUNCTION JOB QUEUE
 * Durable job metadata and leases only; it never executes user code.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = 64 * 1024;

export class FunctionJobQueueError extends Error {
  constructor(message, code = "FUNCTION_JOB_QUEUE_ERROR") {
    super(message);
    this.name = "FunctionJobQueueError";
    this.code = code;
  }
}

function encodeJson(value, limit, label) {
  let encoded;
  try { encoded = JSON.stringify(value === undefined ? null : value); }
  catch { throw new FunctionJobQueueError(`${label} must be JSON serializable.`, "INVALID_JOB_JSON"); }
  if (typeof encoded !== "string") {
    throw new FunctionJobQueueError(`${label} must be a JSON value.`, "INVALID_JOB_JSON");
  }
  if (Buffer.byteLength(encoded, "utf8") > limit) {
    throw new FunctionJobQueueError(`${label} exceeds the configured size limit.`, "JOB_DATA_TOO_LARGE");
  }
  return encoded;
}

function decode(row) {
  if (!row) return null;
  let payload = null;
  let result = null;
  try { payload = JSON.parse(row.payload_json); } catch {}
  try { result = row.result_json === null ? null : JSON.parse(row.result_json); } catch {}
  return Object.freeze({
    id: row.id, projectId: row.project_id, functionName: row.function_name,
    payload, status: row.status, attempts: row.attempts, maxAttempts: row.max_attempts,
    availableAt: row.available_at, createdAt: row.created_at, updatedAt: row.updated_at,
    leaseExpiresAt: row.lease_expires_at, result, errorCode: row.error_code
  });
}

export class SQLiteFunctionJobQueue {
  constructor(databasePath) {
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new FunctionJobQueueError("A database path is required.", "INVALID_DATABASE_PATH");
    }
    this.db = new DatabaseSync(databasePath);
    this.closed = false;
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS function_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        function_name TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','running','succeeded','failed')),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
        max_attempts INTEGER NOT NULL CHECK(max_attempts BETWEEN 1 AND 25),
        available_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        lease_token TEXT,
        lease_expires_at INTEGER,
        result_json TEXT,
        error_code TEXT,
        FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_function_jobs_claim
        ON function_jobs(status, available_at, created_at);
      CREATE INDEX IF NOT EXISTS idx_function_jobs_project
        ON function_jobs(project_id, created_at DESC);
    `);
    this.insert = this.db.prepare(`
      INSERT INTO function_jobs
      (id, project_id, function_name, payload_json, status, attempts, max_attempts,
       available_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?)
    `);
    this.getById = this.db.prepare("SELECT * FROM function_jobs WHERE id = ?");
    this.getNext = this.db.prepare("SELECT * FROM function_jobs WHERE status = 'queued' AND available_at <= ? ORDER BY available_at ASC, created_at ASC LIMIT 1");
    this.updateLease = this.db.prepare("UPDATE function_jobs SET status = 'running', attempts = attempts + 1, lease_token = ?, lease_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'");
    this.completeStatement = this.db.prepare("UPDATE function_jobs SET status = 'succeeded', result_json = ?, lease_token = NULL, lease_expires_at = NULL, updated_at = ?, error_code = NULL WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?");
    this.failStatement = this.db.prepare("UPDATE function_jobs SET status = ?, available_at = ?, error_code = ?, lease_token = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?");
    this.listStatement = this.db.prepare("SELECT * FROM function_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?");
    this.expireStatement = this.db.prepare(`
      UPDATE function_jobs
      SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
          available_at = ?, lease_token = NULL, lease_expires_at = NULL,
          error_code = 'LEASE_EXPIRED', updated_at = ?
      WHERE status = 'running' AND lease_expires_at <= ?
    `);
  }

  assertOpen() {
    if (this.closed) throw new FunctionJobQueueError("Function job queue is closed.", "QUEUE_CLOSED");
  }

  transaction(callback) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = callback();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  enqueue({ id = randomUUID(), projectId, functionName, payload = null, maxAttempts = 3, now = Date.now(), availableAt = now } = {}) {
    this.assertOpen();
    if (typeof id !== "string" || !id.trim() || id.length > 128 ||
        typeof projectId !== "string" || !projectId.trim() || projectId.length > 128 ||
        typeof functionName !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(functionName) ||
        !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 25 ||
        !Number.isSafeInteger(availableAt) || availableAt < 0 ||
        !Number.isSafeInteger(now) || now < 0) {
      throw new FunctionJobQueueError("Invalid function job declaration.", "INVALID_JOB");
    }
    const encoded = encodeJson(payload, MAX_PAYLOAD_BYTES, "Function job payload");
    this.insert.run(id, projectId, functionName, encoded, maxAttempts, availableAt, now, now);
    return decode(this.getById.get(id));
  }

  claim({ workerId, now = Date.now(), leaseMs = 30000, functionNames = null } = {}) {
    this.assertOpen();
    if (typeof workerId !== "string" || !workerId.trim() || workerId.length > 128 ||
        !Number.isSafeInteger(now) || now < 0 ||
        !Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) {
      throw new FunctionJobQueueError("Invalid worker lease request.", "INVALID_WORKER_LEASE");
    }
    if (functionNames !== null && (!Array.isArray(functionNames) || functionNames.length > 100 ||
        functionNames.some(name => typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(name)))) {
      throw new FunctionJobQueueError("Worker function allowlist is invalid.", "INVALID_WORKER_FUNCTIONS");
    }
    if (Array.isArray(functionNames) && functionNames.length === 0) return null;
    return this.transaction(() => {
      this.expireStatement.run(now, now, now);
      const row = functionNames === null
        ? this.getNext.get(now)
        : this.db.prepare("SELECT * FROM function_jobs WHERE status = 'queued' AND available_at <= ? AND function_name IN (" +
          functionNames.map(() => "?").join(",") +
          ") ORDER BY available_at ASC, created_at ASC LIMIT 1").get(now, ...functionNames);
      if (!row) return null;
      const leaseToken = randomUUID();
      const updated = this.updateLease.run(leaseToken, now + leaseMs, now, row.id);
      if (Number(updated.changes) !== 1) return null;
      return Object.freeze({ ...decode(this.getById.get(row.id)), workerId, leaseToken });
    });
  }

  complete({ id, leaseToken, result = null, now = Date.now() } = {}) {
    this.assertOpen();
    const encoded = encodeJson(result, MAX_RESULT_BYTES, "Function job result");
    if (typeof id !== "string" || typeof leaseToken !== "string" || !Number.isSafeInteger(now) || now < 0) {
      throw new FunctionJobQueueError("Invalid function job completion.", "INVALID_JOB_COMPLETION");
    }
    return Number(this.completeStatement.run(encoded, now, id, leaseToken, now).changes) === 1;
  }

  fail({ id, leaseToken, errorCode = "FUNCTION_EXECUTION_FAILED", retryDelayMs = 0, now = Date.now() } = {}) {
    this.assertOpen();
    if (typeof id !== "string" || typeof leaseToken !== "string" ||
        typeof errorCode !== "string" || !/^[A-Z0-9_]{1,80}$/.test(errorCode) ||
        !Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 86400000 ||
        !Number.isSafeInteger(now) || now < 0) {
      throw new FunctionJobQueueError("Invalid function job failure.", "INVALID_JOB_FAILURE");
    }
    const row = this.getById.get(id);
    if (!row || row.status !== "running" || row.lease_token !== leaseToken || row.lease_expires_at <= now) return false;
    const retry = row.attempts < row.max_attempts;
    return Number(this.failStatement.run(retry ? "queued" : "failed", now + retryDelayMs, errorCode, now, id, leaseToken, now).changes) === 1;
  }

  get(id) {
    this.assertOpen();
    return decode(this.getById.get(id));
  }

  listProject(projectId, limit = 100) {
    this.assertOpen();
    if (typeof projectId !== "string" || !projectId ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new FunctionJobQueueError("Invalid function job query.", "INVALID_JOB_QUERY");
    }
    return this.listStatement.all(projectId, limit).map(decode);
  }

  checkConnection() {
    if (this.closed) return false;
    try { this.db.prepare("SELECT 1").get(); return true; }
    catch { return false; }
  }

  close() {
    if (this.closed) return false;
    this.closed = true;
    this.db.close();
    return true;
  }
}
