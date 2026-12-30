/*
 * BALABASE PERSISTENT AI USAGE QUOTA STORE
 * Atomic project usage accounting; does not invoke AI providers.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export class AiQuotaStoreError extends Error {
  constructor(message, code = "AI_QUOTA_STORE_ERROR") {
    super(message); this.name = "AiQuotaStoreError"; this.code = code;
  }
}
function required(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 || /[\\/\\0]/.test(value)) {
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
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(project_id, period_start)
      );
      CREATE TABLE IF NOT EXISTS ai_usage_events (
        request_id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
        period_start INTEGER NOT NULL, provider TEXT NOT NULL,
        model TEXT NOT NULL, input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_usage_project_period
        ON ai_usage_events(project_id, period_start, created_at);
    `);
  }
  getUsage(projectId, periodStart) {
    const project = required(projectId, "project ID");
    const period = count(periodStart, "period start");
    const row = this.db.prepare("SELECT requests, input_tokens, output_tokens, updated_at FROM ai_usage_buckets WHERE project_id = ? AND period_start = ?").get(project, period);
    return row ? { projectId: project, periodStart: period, requests: row.requests, inputTokens: row.input_tokens, outputTokens: row.output_tokens, updatedAt: row.updated_at } :
      { projectId: project, periodStart: period, requests: 0, inputTokens: 0, outputTokens: 0, updatedAt: null };
  }
  consume({ projectId, requestId = randomUUID(), periodStart, provider = "external", model = "unspecified", inputTokens = 0, outputTokens = 0, limits, now = Date.now() } = {}) {
    const project = required(projectId, "project ID");
    const request = required(requestId, "request ID");
    const cleanProvider = required(provider, "provider");
    const cleanModel = required(model, "model");
    const period = count(periodStart, "period start");
    const input = count(inputTokens, "input token count");
    const output = count(outputTokens, "output token count");
    const timestamp = count(now, "timestamp");
    if (!limits || typeof limits !== "object") throw new AiQuotaStoreError("AI quota limits are required.", "INVALID_AI_LIMITS");
    const maxRequests = count(limits.maxRequests, "request limit");
    const maxInput = count(limits.maxInputTokens, "input token limit");
    const maxOutput = count(limits.maxOutputTokens, "output token limit");

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existingEvent = this.db.prepare("SELECT project_id FROM ai_usage_events WHERE request_id = ?").get(request);
      if (existingEvent) {
        if (existingEvent.project_id !== project) throw new AiQuotaStoreError("Request ID already belongs to another project.", "AI_USAGE_IDEMPOTENCY_CONFLICT");
        const usage = this.getUsage(project, period);
        this.db.exec("COMMIT");
        return { allowed: true, duplicate: true, usage };
      }
      const current = this.getUsage(project, period);
      const next = {
        requests: current.requests + 1,
        inputTokens: current.inputTokens + input,
        outputTokens: current.outputTokens + output
      };
      if (!Number.isSafeInteger(next.requests) || !Number.isSafeInteger(next.inputTokens) || !Number.isSafeInteger(next.outputTokens)) {
        throw new AiQuotaStoreError("AI usage counter overflow.", "AI_USAGE_OVERFLOW");
      }
      if (next.requests > maxRequests || next.inputTokens > maxInput || next.outputTokens > maxOutput) {
        this.db.exec("COMMIT");
        return { allowed: false, duplicate: false, reason: "QUOTA_EXCEEDED", usage: current };
      }
      this.db.prepare(`
        INSERT INTO ai_usage_buckets(project_id, period_start, requests, input_tokens, output_tokens, updated_at)
        VALUES (?, ?, 1, ?, ?, ?)
        ON CONFLICT(project_id, period_start) DO UPDATE SET
          requests = requests + 1, input_tokens = input_tokens + excluded.input_tokens,
          output_tokens = output_tokens + excluded.output_tokens, updated_at = excluded.updated_at
      `).run(project, period, input, output, timestamp);
      this.db.prepare(`
        INSERT INTO ai_usage_events(request_id, project_id, period_start, provider, model, input_tokens, output_tokens, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(request, project, period, cleanProvider, cleanModel, input, output, timestamp);
      const usage = this.getUsage(project, period);
      this.db.exec("COMMIT");
      return { allowed: true, duplicate: false, usage };
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }
  checkConnection() { try { this.db.prepare("SELECT 1").get(); return true; } catch { return false; } }
  close() { this.db.close(); }
}
