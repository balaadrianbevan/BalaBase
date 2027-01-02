/*
 * BALABASE PERSISTENT AI USAGE QUOTA STORE
 * Implements the AI request service's atomic daily allowance contract.
 * Stores aggregate character counts only; never stores prompts or completions.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";

export class AiQuotaStoreError extends Error {
  constructor(message, code = "AI_QUOTA_STORE_ERROR") {
    super(message); this.name = "AiQuotaStoreError"; this.code = code;
  }
}
function required(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 || value.includes("/") || value.includes("\\") || value.includes("\0")) {
    throw new AiQuotaStoreError(`Invalid ${label}.`, "INVALID_AI_USAGE");
  }
  return value.trim();
}
function count(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new AiQuotaStoreError(`Invalid ${label}.`, "INVALID_AI_USAGE");
  return value;
}
export class SQLiteAiQuotaStore {
  constructor(databasePath = "./data/balabase-ai-usage.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) throw new AiQuotaStoreError("An AI usage database path is required.", "INVALID_DATABASE_PATH");
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_usage_buckets (
        project_id TEXT NOT NULL, period_start INTEGER NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        input_chars INTEGER NOT NULL DEFAULT 0,
        output_chars INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(project_id, period_start)
      );
      CREATE TABLE IF NOT EXISTS ai_usage_events (
        request_id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
        period_start INTEGER NOT NULL, input_chars INTEGER NOT NULL,
        output_chars INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_usage_project_period
        ON ai_usage_events(project_id, period_start, created_at);
      CREATE TABLE IF NOT EXISTS ai_account_usage_buckets (
        account_id TEXT NOT NULL, period_start INTEGER NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0, input_chars INTEGER NOT NULL DEFAULT 0,
        output_chars INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
        PRIMARY KEY(account_id, period_start)
      );
      CREATE TABLE IF NOT EXISTS ai_account_usage_events (
        request_id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
        period_start INTEGER NOT NULL, input_chars INTEGER NOT NULL,
        output_chars INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_account_usage_period
        ON ai_account_usage_events(account_id, period_start, created_at);
    `);
  }
  getUsage(projectId, periodStart) {
    const project = required(projectId, "project ID");
    const period = count(periodStart, "period start");
    const row = this.db.prepare("SELECT requests, input_chars, output_chars, updated_at FROM ai_usage_buckets WHERE project_id = ? AND period_start = ?").get(project, period);
    return row ? { projectId: project, periodStart: period, requests: row.requests, inputChars: row.input_chars, outputChars: row.output_chars, updatedAt: row.updated_at } :
      { projectId: project, periodStart: period, requests: 0, inputChars: 0, outputChars: 0, updatedAt: null };
  }
  consume({ requestId, projectId, inputChars, maxRequestsPerDay, now = Date.now(), periodStart = Math.floor(now / 86400000) * 86400000 } = {}) {
    const project = required(projectId, "project ID");
    const request = required(requestId, "request ID");
    const input = count(inputChars, "input character count");
    const limit = count(maxRequestsPerDay, "daily request limit");
    const timestamp = count(now, "timestamp");
    const period = count(periodStart, "period start");
    if (limit < 1) throw new AiQuotaStoreError("Daily request limit must be positive.", "INVALID_AI_LIMITS");

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db.prepare("SELECT project_id, period_start, input_chars FROM ai_usage_events WHERE request_id = ?").get(request);
      if (existing) {
        if (existing.project_id !== project || existing.period_start !== period || existing.input_chars !== input) {
          throw new AiQuotaStoreError("Request ID is already assigned to another project or period.", "AI_USAGE_IDEMPOTENCY_CONFLICT");
        }
        const usage = this.getUsage(project, period);
        this.db.exec("COMMIT");
        return { allowed: true, duplicate: true, usage };
      }
      const current = this.getUsage(project, period);
      if (!Number.isSafeInteger(current.requests + 1) ||
          !Number.isSafeInteger(current.inputChars + input)) {
        throw new AiQuotaStoreError("AI input usage counter overflow.", "AI_USAGE_OVERFLOW");
      }
      if (current.requests + 1 > limit) {
        this.db.exec("COMMIT");
        return { allowed: false, duplicate: false, reason: "QUOTA_EXCEEDED", usage: current };
      }
      this.db.prepare(`
        INSERT INTO ai_usage_buckets(project_id, period_start, requests, input_chars, output_chars, updated_at)
        VALUES (?, ?, 1, ?, 0, ?)
        ON CONFLICT(project_id, period_start) DO UPDATE SET
          requests = requests + 1, input_chars = input_chars + excluded.input_chars,
          updated_at = excluded.updated_at
      `).run(project, period, input, timestamp);
      this.db.prepare(`
        INSERT INTO ai_usage_events(request_id, project_id, period_start, input_chars, output_chars, created_at)
        VALUES (?, ?, ?, ?, 0, ?)
      `).run(request, project, period, input, timestamp);
      const usage = this.getUsage(project, period);
      this.db.exec("COMMIT");
      return { allowed: true, duplicate: false, usage };
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }
  recordOutput({ requestId, projectId, outputChars, now = Date.now() } = {}) {
    const request = required(requestId, "request ID");
    const project = required(projectId, "project ID");
    const output = count(outputChars, "output character count");
    const timestamp = count(now, "timestamp");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const event = this.db.prepare("SELECT period_start, output_chars FROM ai_usage_events WHERE request_id = ? AND project_id = ?").get(request, project);
      if (!event) { this.db.exec("COMMIT"); return false; }
      const delta = output - event.output_chars;
      const nextTotal = this.getUsage(project, event.period_start).outputChars + delta;
      if (!Number.isSafeInteger(nextTotal) || nextTotal < 0) throw new AiQuotaStoreError("AI output usage counter overflow.", "AI_USAGE_OVERFLOW");
      this.db.prepare("UPDATE ai_usage_events SET output_chars = ? WHERE request_id = ? AND project_id = ?").run(output, request, project);
      this.db.prepare("UPDATE ai_usage_buckets SET output_chars = ?, updated_at = ? WHERE project_id = ? AND period_start = ?").run(nextTotal, timestamp, project, event.period_start);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }
  getAccountUsage(accountId, periodStart) {
    const account = required(accountId, "account ID");
    const period = count(periodStart, "period start");
    const row = this.db.prepare("SELECT requests,input_chars,output_chars,updated_at FROM ai_account_usage_buckets WHERE account_id=? AND period_start=?").get(account, period);
    return row ? { accountId: account, periodStart: period, requests: row.requests, inputChars: row.input_chars, outputChars: row.output_chars, updatedAt: row.updated_at } :
      { accountId: account, periodStart: period, requests: 0, inputChars: 0, outputChars: 0, updatedAt: null };
  }
  consumeAccount({ requestId, accountId, inputChars, maxRequestsPerDay, now = Date.now(), periodStart = Math.floor(now / 86400000) * 86400000 } = {}) {
    const account = required(accountId, "account ID"), request = required(requestId, "request ID");
    const input = count(inputChars, "input character count"), limit = count(maxRequestsPerDay, "daily request limit");
    const timestamp = count(now, "timestamp"), period = count(periodStart, "period start");
    if (limit < 1) throw new AiQuotaStoreError("Daily request limit must be positive.", "INVALID_AI_LIMITS");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db.prepare("SELECT account_id,period_start,input_chars FROM ai_account_usage_events WHERE request_id=?").get(request);
      if (existing) {
        if (existing.account_id !== account || existing.period_start !== period || existing.input_chars !== input)
          throw new AiQuotaStoreError("Request ID is already assigned to another account or period.", "AI_USAGE_IDEMPOTENCY_CONFLICT");
        const usage = this.getAccountUsage(account, period); this.db.exec("COMMIT");
        return { allowed: true, duplicate: true, usage };
      }
      const current = this.getAccountUsage(account, period);
      if (!Number.isSafeInteger(current.requests + 1) || !Number.isSafeInteger(current.inputChars + input))
        throw new AiQuotaStoreError("AI account usage counter overflow.", "AI_USAGE_OVERFLOW");
      if (current.requests + 1 > limit) {
        this.db.exec("COMMIT"); return { allowed: false, duplicate: false, reason: "QUOTA_EXCEEDED", usage: current };
      }
      this.db.prepare(`INSERT INTO ai_account_usage_buckets(account_id,period_start,requests,input_chars,output_chars,updated_at)
        VALUES(?,?,1,?,0,?) ON CONFLICT(account_id,period_start) DO UPDATE SET
        requests=requests+1,input_chars=input_chars+excluded.input_chars,updated_at=excluded.updated_at`).run(account, period, input, timestamp);
      this.db.prepare(`INSERT INTO ai_account_usage_events(request_id,account_id,period_start,input_chars,output_chars,created_at)
        VALUES(?,?,?,?,0,?)`).run(request, account, period, input, timestamp);
      const usage = this.getAccountUsage(account, period); this.db.exec("COMMIT");
      return { allowed: true, duplicate: false, usage };
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch {} throw error; }
  }
  recordAccountOutput({ requestId, accountId, outputChars, now = Date.now() } = {}) {
    const request = required(requestId, "request ID"), account = required(accountId, "account ID");
    const output = count(outputChars, "output character count"), timestamp = count(now, "timestamp");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const event = this.db.prepare("SELECT period_start,output_chars FROM ai_account_usage_events WHERE request_id=? AND account_id=?").get(request, account);
      if (!event) { this.db.exec("COMMIT"); return false; }
      const delta = output - event.output_chars, next = this.getAccountUsage(account, event.period_start).outputChars + delta;
      if (!Number.isSafeInteger(next) || next < 0) throw new AiQuotaStoreError("AI account output counter overflow.", "AI_USAGE_OVERFLOW");
      this.db.prepare("UPDATE ai_account_usage_events SET output_chars=? WHERE request_id=? AND account_id=?").run(output, request, account);
      this.db.prepare("UPDATE ai_account_usage_buckets SET output_chars=?,updated_at=? WHERE account_id=? AND period_start=?").run(next, timestamp, account, event.period_start);
      this.db.exec("COMMIT"); return true;
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch {} throw error; }
  }
  checkConnection() { try { this.db.prepare("SELECT 1").get(); return true; } catch { return false; } }
  close() { this.db.close(); }
}
