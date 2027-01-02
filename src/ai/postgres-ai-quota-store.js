/*
 * BALABASE POSTGRESQL AI USAGE QUOTA STORE
 * Shared atomic daily allowances; stores aggregate counts only.
 * Never stores prompts or completions. Pool ownership remains with caller.
 * FOR THE GLORY OF YAHUAH
 */
import { AiQuotaStoreError } from "./ai-quota-store.js";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const validSchema = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(value);
function required(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 ||
      value.includes("/") || value.includes("\\") || value.includes("\0")) {
    throw new AiQuotaStoreError(`Invalid ${label}.`, "INVALID_AI_USAGE");
  }
  return value.trim();
}
function count(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AiQuotaStoreError(`Invalid ${label}.`, "INVALID_AI_USAGE");
  }
  return value;
}
function safeDbCount(value, label) {
  let parsed;
  try { parsed = BigInt(value ?? 0); }
  catch { throw new AiQuotaStoreError(`Invalid ${label} counter.`, "AI_USAGE_OVERFLOW"); }
  if (parsed < 0n || parsed > MAX_SAFE) {
    throw new AiQuotaStoreError(`${label} counter exceeds the safe integer range.`, "AI_USAGE_OVERFLOW");
  }
  return Number(parsed);
}
function safeSum(a, b, label) {
  const sum = BigInt(safeDbCount(a, label)) + BigInt(safeDbCount(b, label));
  if (sum > MAX_SAFE) throw new AiQuotaStoreError(`${label} counter overflow.`, "AI_USAGE_OVERFLOW");
  return Number(sum);
}

export class PostgresAiQuotaStore {
  constructor({ pool, schemaName = "balabase_ai" } = {}) {
    if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
      throw new TypeError("A PostgreSQL pool with query() and connect() is required.");
    }
    if (!validSchema(schemaName)) throw new AiQuotaStoreError("Invalid AI quota schema.", "INVALID_AI_SCHEMA");
    this.pool = pool;
    this.schema = `"${schemaName}"`;
    this.closed = false;
    this.schemaPromise = null;
  }

  async ensureSchema() {
    this.assertOpen();
    if (!this.schemaPromise) {
      this.schemaPromise = (async () => {
        await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
        await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}.ai_usage_buckets (
          project_id TEXT NOT NULL,
          period_start BIGINT NOT NULL CHECK(period_start >= 0),
          requests BIGINT NOT NULL DEFAULT 0 CHECK(requests >= 0),
          input_chars BIGINT NOT NULL DEFAULT 0 CHECK(input_chars >= 0),
          output_chars BIGINT NOT NULL DEFAULT 0 CHECK(output_chars >= 0),
          updated_at BIGINT NOT NULL CHECK(updated_at >= 0),
          PRIMARY KEY(project_id, period_start)
        )`);
        await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}.ai_usage_events (
          request_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          period_start BIGINT NOT NULL CHECK(period_start >= 0),
          input_chars BIGINT NOT NULL CHECK(input_chars >= 0),
          output_chars BIGINT NOT NULL DEFAULT 0 CHECK(output_chars >= 0),
          created_at BIGINT NOT NULL CHECK(created_at >= 0)
        )`);
        await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_usage_events_project_period
          ON ${this.schema}.ai_usage_events(project_id, period_start, created_at)`);
        await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}.ai_account_usage_buckets (
          account_id TEXT NOT NULL, period_start BIGINT NOT NULL CHECK(period_start >= 0),
          requests BIGINT NOT NULL DEFAULT 0 CHECK(requests >= 0), input_chars BIGINT NOT NULL DEFAULT 0 CHECK(input_chars >= 0),
          output_chars BIGINT NOT NULL DEFAULT 0 CHECK(output_chars >= 0), updated_at BIGINT NOT NULL CHECK(updated_at >= 0),
          PRIMARY KEY(account_id, period_start)
        )`);
        await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}.ai_account_usage_events (
          request_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, period_start BIGINT NOT NULL CHECK(period_start >= 0),
          input_chars BIGINT NOT NULL CHECK(input_chars >= 0), output_chars BIGINT NOT NULL DEFAULT 0 CHECK(output_chars >= 0),
          created_at BIGINT NOT NULL CHECK(created_at >= 0)
        )`);
        await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_account_usage_period
          ON ${this.schema}.ai_account_usage_events(account_id, period_start, created_at)`);
      })().catch(error => {
        this.schemaPromise = null;
        throw error;
      });
    }
    await this.schemaPromise;
  }

  assertOpen() {
    if (this.closed) throw new AiQuotaStoreError("AI quota store is closed.", "AI_QUOTA_STORE_CLOSED");
  }

  async getUsage(projectId, periodStart) {
    const project = required(projectId, "project ID");
    const period = count(periodStart, "period start");
    await this.ensureSchema();
    const result = await this.pool.query(
      `SELECT requests,input_chars,output_chars,updated_at FROM ${this.schema}.ai_usage_buckets WHERE project_id=$1 AND period_start=$2`,
      [project, period]
    );
    const row = result.rows[0];
    return row ? {
      projectId: project, periodStart: period,
      requests: safeDbCount(row.requests, "request"),
      inputChars: safeDbCount(row.input_chars, "input"),
      outputChars: safeDbCount(row.output_chars, "output"),
      updatedAt: safeDbCount(row.updated_at, "updated timestamp")
    } : { projectId: project, periodStart: period, requests: 0, inputChars: 0, outputChars: 0, updatedAt: null };
  }

  async consume({ requestId, projectId, inputChars, maxRequestsPerDay, now = Date.now(),
    periodStart = Math.floor(now / 86400000) * 86400000 } = {}) {
    const project = required(projectId, "project ID");
    const request = required(requestId, "request ID");
    const input = count(inputChars, "input character count");
    const limit = count(maxRequestsPerDay, "daily request limit");
    const timestamp = count(now, "timestamp");
    const period = count(periodStart, "period start");
    if (limit < 1) throw new AiQuotaStoreError("Daily request limit must be positive.", "INVALID_AI_LIMITS");
    await this.ensureSchema();
    const client = await this.pool.connect();
    let began = false;
    try {
      await client.query("BEGIN");
      began = true;
      await client.query(`INSERT INTO ${this.schema}.ai_usage_buckets
        (project_id,period_start,requests,input_chars,output_chars,updated_at)
        VALUES($1,$2,0,0,0,$3) ON CONFLICT(project_id,period_start) DO NOTHING`,
        [project, period, timestamp]);
      const bucket = (await client.query(
        `SELECT requests,input_chars,output_chars,updated_at FROM ${this.schema}.ai_usage_buckets
         WHERE project_id=$1 AND period_start=$2 FOR UPDATE`, [project, period]
      )).rows[0];
      const existing = (await client.query(
        `SELECT project_id,period_start,input_chars FROM ${this.schema}.ai_usage_events WHERE request_id=$1`,
        [request]
      )).rows[0];
      if (existing) {
        if (existing.project_id !== project ||
            safeDbCount(existing.period_start, "period") !== period ||
            safeDbCount(existing.input_chars, "input") !== input) {
          throw new AiQuotaStoreError("Request ID is already assigned to another project or period.", "AI_USAGE_IDEMPOTENCY_CONFLICT");
        }
        await client.query("COMMIT");
        began = false;
        return { allowed: true, duplicate: true, usage: {
          projectId: project, periodStart: period,
          requests: safeDbCount(bucket.requests, "request"),
          inputChars: safeDbCount(bucket.input_chars, "input"),
          outputChars: safeDbCount(bucket.output_chars, "output"),
          updatedAt: safeDbCount(bucket.updated_at, "updated timestamp")
        }};
      }
      const requests = safeDbCount(bucket.requests, "request");
      const inputTotal = safeSum(bucket.input_chars, input, "input");
      if (requests >= limit) {
        await client.query("COMMIT");
        began = false;
        return { allowed: false, duplicate: false, reason: "QUOTA_EXCEEDED", usage: {
          projectId: project, periodStart: period, requests,
          inputChars: safeDbCount(bucket.input_chars, "input"),
          outputChars: safeDbCount(bucket.output_chars, "output"),
          updatedAt: safeDbCount(bucket.updated_at, "updated timestamp")
        }};
      }
      const nextRequests = safeSum(requests, 1, "request");
      await client.query(`UPDATE ${this.schema}.ai_usage_buckets
        SET requests=$3,input_chars=$4,updated_at=$5 WHERE project_id=$1 AND period_start=$2`,
        [project, period, nextRequests, inputTotal, timestamp]);
      await client.query(`INSERT INTO ${this.schema}.ai_usage_events
        (request_id,project_id,period_start,input_chars,output_chars,created_at)
        VALUES($1,$2,$3,$4,0,$5)`, [request, project, period, input, timestamp]);
      await client.query("COMMIT");
      began = false;
      return { allowed: true, duplicate: false, usage: {
        projectId: project, periodStart: period, requests: nextRequests,
        inputChars: inputTotal, outputChars: safeDbCount(bucket.output_chars, "output"),
        updatedAt: timestamp
      }};
    } catch (error) {
      if (began) { try { await client.query("ROLLBACK"); } catch {} }
      if (error?.code === "23505") {
        throw new AiQuotaStoreError("Request ID is already assigned to another project or period.", "AI_USAGE_IDEMPOTENCY_CONFLICT");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async recordOutput({ requestId, projectId, outputChars, now = Date.now() } = {}) {
    const request = required(requestId, "request ID");
    const project = required(projectId, "project ID");
    const output = count(outputChars, "output character count");
    const timestamp = count(now, "timestamp");
    await this.ensureSchema();
    const client = await this.pool.connect();
    let began = false;
    try {
      await client.query("BEGIN");
      began = true;
      const eventRef = (await client.query(
        `SELECT period_start FROM ${this.schema}.ai_usage_events WHERE request_id=$1 AND project_id=$2`,
        [request, project]
      )).rows[0];
      if (!eventRef) {
        await client.query("COMMIT"); began = false; return false;
      }
      const period = safeDbCount(eventRef.period_start, "period");
      const bucket = (await client.query(
        `SELECT output_chars FROM ${this.schema}.ai_usage_buckets WHERE project_id=$1 AND period_start=$2 FOR UPDATE`,
        [project, period]
      )).rows[0];
      const event = (await client.query(
        `SELECT output_chars FROM ${this.schema}.ai_usage_events WHERE request_id=$1 AND project_id=$2 FOR UPDATE`,
        [request, project]
      )).rows[0];
      if (!event || !bucket) throw new AiQuotaStoreError("AI usage event is inconsistent.", "AI_USAGE_INTEGRITY_ERROR");
      const previous = safeDbCount(event.output_chars, "event output");
      const current = safeDbCount(bucket.output_chars, "output");
      const next = BigInt(current) + BigInt(output) - BigInt(previous);
      if (next < 0n || next > MAX_SAFE) throw new AiQuotaStoreError("AI output usage counter overflow.", "AI_USAGE_OVERFLOW");
      await client.query(`UPDATE ${this.schema}.ai_usage_events SET output_chars=$3 WHERE request_id=$1 AND project_id=$2`,
        [request, project, output]);
      await client.query(`UPDATE ${this.schema}.ai_usage_buckets SET output_chars=$3,updated_at=$4
        WHERE project_id=$1 AND period_start=$2`, [project, period, Number(next), timestamp]);
      await client.query("COMMIT"); began = false;
      return true;
    } catch (error) {
      if (began) { try { await client.query("ROLLBACK"); } catch {} }
      throw error;
    } finally {
      client.release();
    }
  }

  async getAccountUsage(accountId, periodStart) {
    const account=required(accountId,"account ID"), period=count(periodStart,"period start");
    await this.ensureSchema();
    const row=(await this.pool.query(`SELECT requests,input_chars,output_chars,updated_at FROM ${this.schema}.ai_account_usage_buckets WHERE account_id=$1 AND period_start=$2`,[account,period])).rows[0];
    return row ? {accountId:account,periodStart:period,requests:safeDbCount(row.requests,"request"),inputChars:safeDbCount(row.input_chars,"input"),outputChars:safeDbCount(row.output_chars,"output"),updatedAt:safeDbCount(row.updated_at,"updated timestamp")} :
      {accountId:account,periodStart:period,requests:0,inputChars:0,outputChars:0,updatedAt:null};
  }
  async consumeAccount({requestId,accountId,inputChars,maxRequestsPerDay,now=Date.now(),periodStart=Math.floor(now/86400000)*86400000}={}) {
    const account=required(accountId,"account ID"),request=required(requestId,"request ID"),input=count(inputChars,"input character count");
    const limit=count(maxRequestsPerDay,"daily request limit"),timestamp=count(now,"timestamp"),period=count(periodStart,"period start");
    if(limit<1) throw new AiQuotaStoreError("Daily request limit must be positive.","INVALID_AI_LIMITS");
    await this.ensureSchema(); const client=await this.pool.connect(); let began=false;
    try {
      await client.query("BEGIN"); began=true;
      await client.query(`INSERT INTO ${this.schema}.ai_account_usage_buckets(account_id,period_start,requests,input_chars,output_chars,updated_at)
        VALUES($1,$2,0,0,0,$3) ON CONFLICT(account_id,period_start) DO NOTHING`,[account,period,timestamp]);
      const bucket=(await client.query(`SELECT requests,input_chars,output_chars,updated_at FROM ${this.schema}.ai_account_usage_buckets
        WHERE account_id=$1 AND period_start=$2 FOR UPDATE`,[account,period])).rows[0];
      const existing=(await client.query(`SELECT account_id,period_start,input_chars FROM ${this.schema}.ai_account_usage_events WHERE request_id=$1`,[request])).rows[0];
      if(existing) {
        if(existing.account_id!==account||safeDbCount(existing.period_start,"period")!==period||safeDbCount(existing.input_chars,"input")!==input)
          throw new AiQuotaStoreError("Request ID is already assigned to another account or period.","AI_USAGE_IDEMPOTENCY_CONFLICT");
        await client.query("COMMIT");began=false;
        return {allowed:true,duplicate:true,usage:{accountId:account,periodStart:period,requests:safeDbCount(bucket.requests,"request"),inputChars:safeDbCount(bucket.input_chars,"input"),outputChars:safeDbCount(bucket.output_chars,"output"),updatedAt:safeDbCount(bucket.updated_at,"updated timestamp")}};
      }
      const requests=safeDbCount(bucket.requests,"request"),inputTotal=safeSum(bucket.input_chars,input,"input");
      if(requests>=limit){await client.query("COMMIT");began=false;return {allowed:false,duplicate:false,reason:"QUOTA_EXCEEDED",usage:{accountId:account,periodStart:period,requests,inputChars:safeDbCount(bucket.input_chars,"input"),outputChars:safeDbCount(bucket.output_chars,"output"),updatedAt:safeDbCount(bucket.updated_at,"updated timestamp")}};}
      await client.query(`UPDATE ${this.schema}.ai_account_usage_buckets SET requests=$1,input_chars=$2,updated_at=$3 WHERE account_id=$4 AND period_start=$5`,[requests+1,inputTotal,timestamp,account,period]);
      await client.query(`INSERT INTO ${this.schema}.ai_account_usage_events(request_id,account_id,period_start,input_chars,output_chars,created_at) VALUES($1,$2,$3,$4,0,$5)`,[request,account,period,input,timestamp]);
      await client.query("COMMIT");began=false;
      return {allowed:true,duplicate:false,usage:{accountId:account,periodStart:period,requests:requests+1,inputChars:inputTotal,outputChars:safeDbCount(bucket.output_chars,"output"),updatedAt:timestamp}};
    } catch(error){if(began)await client.query("ROLLBACK").catch(()=>{});throw error;} finally{client.release();}
  }
  async recordAccountOutput({requestId,accountId,outputChars,now=Date.now()}={}) {
    const request=required(requestId,"request ID"),account=required(accountId,"account ID"),output=count(outputChars,"output character count"),timestamp=count(now,"timestamp");
    await this.ensureSchema();const client=await this.pool.connect();let began=false;
    try {
      await client.query("BEGIN");began=true;
      const event=(await client.query(`SELECT period_start,output_chars FROM ${this.schema}.ai_account_usage_events WHERE request_id=$1 AND account_id=$2 FOR UPDATE`,[request,account])).rows[0];
      if(!event){await client.query("COMMIT");began=false;return false;}
      const bucket=(await client.query(`SELECT output_chars FROM ${this.schema}.ai_account_usage_buckets WHERE account_id=$1 AND period_start=$2 FOR UPDATE`,[account,event.period_start])).rows[0];
      if(!bucket)throw new AiQuotaStoreError("AI account usage bucket is missing.","AI_USAGE_BUCKET_MISSING");
      const previous=safeDbCount(event.output_chars,"event output"),current=safeDbCount(bucket.output_chars,"output"),next=BigInt(current)+BigInt(output)-BigInt(previous);
      if(next<0n||next>MAX_SAFE)throw new AiQuotaStoreError("AI account output usage overflow.","AI_USAGE_OVERFLOW");
      await client.query(`UPDATE ${this.schema}.ai_account_usage_events SET output_chars=$1 WHERE request_id=$2 AND account_id=$3`,[output,request,account]);
      await client.query(`UPDATE ${this.schema}.ai_account_usage_buckets SET output_chars=$1,updated_at=$2 WHERE account_id=$3 AND period_start=$4`,[Number(next),timestamp,account,event.period_start]);
      await client.query("COMMIT");began=false;return true;
    }catch(error){if(began)await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
  }

  async checkConnection() {
    try { this.assertOpen(); await this.pool.query("SELECT 1"); return true; }
    catch { return false; }
  }

  close() {
    if (this.closed) return false;
    this.closed = true;
    // This adapter borrows the authentication pool; the owner closes it.
    return true;
  }
}
