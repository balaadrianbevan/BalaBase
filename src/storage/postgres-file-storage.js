/*
 * BALABASE POSTGRESQL FILE STORAGE PERSISTENCE
 * PostgreSQL metadata and quota stores. Uses an injected shared pool;
 * never reads credentials and never closes a pool it does not own.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";
import { runPostgresWriteTransaction } from "./postgres-commit-ledger.js";

export const DEFAULT_FILE_STORAGE_QUOTA = Object.freeze({
  maxBytes: 100 * 1024 * 1024, maxFiles: 1000
});
export const DEFAULT_OWNER_FILE_STORAGE_QUOTA = Object.freeze({
  maxBytes: 1024 * 1024 * 1024, maxFiles: 10000
});
export const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000;

export class FileStorageQuotaError extends Error {
  constructor(message, code = "QUOTA_ERROR") {
    super(message); this.name = "FileStorageQuotaError"; this.code = code;
  }
}
export class PostgresFileStorageError extends Error {
  constructor(message, code = "POSTGRES_FILE_STORAGE_ERROR") {
    super(message); this.name = "PostgresFileStorageError"; this.code = code;
  }
}
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const safeCounter = (value, label = "usage counter") => {
  let parsed;
  try { parsed = BigInt(value ?? 0); }
  catch { throw new FileStorageQuotaError(`Invalid ${label}.`, "USAGE_COUNTER_OVERFLOW"); }
  if (parsed < 0n || parsed > MAX_SAFE_BIGINT) throw new FileStorageQuotaError(`${label} exceeds JavaScript's safe integer range.`, "USAGE_COUNTER_OVERFLOW");
  return Number(parsed);
};
const safeCounterTotal = (values, label = "usage total") => {
  const total = values.reduce((sum, value) => sum + BigInt(safeCounter(value, label)), 0n);
  if (total > MAX_SAFE_BIGINT) throw new FileStorageQuotaError(`${label} exceeds JavaScript's safe integer range.`, "USAGE_COUNTER_OVERFLOW");
  return Number(total);
};
const safeCounterSumDifference = (addValues, subtractValues, label) => {
  const total = addValues.reduce((sum, value) => sum + BigInt(safeCounter(value, label)), 0n) -
    subtractValues.reduce((sum, value) => sum + BigInt(safeCounter(value, label)), 0n);
  if (total < 0n || total > MAX_SAFE_BIGINT) throw new FileStorageQuotaError(`${label} exceeds JavaScript's safe integer range.`, "USAGE_COUNTER_OVERFLOW");
  return Number(total);
};
const validSchema = value => typeof value === "string" &&
  /^[a-z][a-z0-9_]{0,62}$/.test(value);
const validId = (value, label) => {
  if (typeof value !== "string" || !value.trim() || value.length > 128)
    throw new PostgresFileStorageError(`Invalid ${label}.`, "INVALID_IDENTIFIER");
  return value.trim();
};
const safeLimit = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new FileStorageQuotaError(`Invalid ${label}.`, "INVALID_QUOTA_LIMIT");
  return value;
};
const safeSize = value => {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new FileStorageQuotaError("File size must be a positive safe integer.", "INVALID_FILE_SIZE");
  return value;
};
const validText = (value, label, maxLength) => {
  if (typeof value !== "string" || !value.trim() ||
      value.length > maxLength || value.includes(String.fromCharCode(0))) {
    throw new PostgresFileStorageError(`Invalid ${label}.`, "INVALID_FILE_METADATA");
  }
  return value;
};
const validTimestamp = value => {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new PostgresFileStorageError("Invalid file creation timestamp.", "INVALID_FILE_TIMESTAMP");
  }
  return date.toISOString();
};
const mapFile = row => row ? ({
  id: row.id, ownerId: row.owner_id, projectId: row.project_id,
  name: row.original_name, contentType: row.content_type,
  size: safeSize(safeCounter(row.size, "file size")), createdAt: row.created_at
}) : null;

class PostgresStoreBase {
  constructor({ pool, schemaName = "balabase" } = {}) {
    if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function")
      throw new TypeError("A compatible PostgreSQL pool is required.");
    if (!validSchema(schemaName)) throw new TypeError("Invalid PostgreSQL schema name.");
    this.pool = pool; this.schemaName = schemaName; this.closed = false;
    this.readyPromise = null;
  }
  get schema() { return `"${this.schemaName}"`; }
  assertOpen() {
    if (this.closed) throw new PostgresFileStorageError("Storage is closed.", "PROVIDER_CLOSED");
  }
  async ensureSchema() {
    this.assertOpen();
    if (!this.readyPromise) this.readyPromise = this.initializeSchema().catch(error => {
      this.readyPromise = null; throw error;
    });
    await this.readyPromise;
  }
  async transaction(callback, ownerId) {
    await this.ensureSchema();
    return runPostgresWriteTransaction({pool:this.pool,schemaName:this.schemaName,callback,ownerId});
  }
  async close() { this.closed = true; /* Shared pool lifecycle belongs to server composition. */ }
}

export class PostgresFileMetadataStore extends PostgresStoreBase {
  async initializeSchema() {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."stored_files" (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
        original_name TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE,
        content_type TEXT NOT NULL, size BIGINT NOT NULL CHECK(size > 0),
        created_at TIMESTAMPTZ NOT NULL
      )`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_stored_files_project
      ON ${this.schema}."stored_files"(owner_id, project_id, created_at DESC)`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_stored_files_owner
      ON ${this.schema}."stored_files"(owner_id)`);
  }
  async insertFile(file) {
    if (!file || typeof file !== "object" || Array.isArray(file)) {
      throw new PostgresFileStorageError("File metadata is required.", "INVALID_FILE_METADATA");
    }
    const id = validId(file.id, "file ID");
    const ownerId = validId(file.ownerId, "owner ID");
    const projectId = validId(file.projectId, "project ID");
    const originalName = validText(file.originalName, "original file name", 1024);
    const storedName = validText(file.storedName, "stored file name", 255);
    const contentType = validText(file.contentType, "file content type", 255);
    const size = safeSize(file.size);
    const createdAt = validTimestamp(file.createdAt);

    await this.ensureSchema();
    const result = await this.transaction(client => client.query(`
      INSERT INTO ${this.schema}."stored_files"
      (id, owner_id, project_id, original_name, stored_name, content_type, size, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [id, ownerId, projectId, originalName, storedName, contentType, size, createdAt]));
    return mapFile(result.rows[0]);
  }
  async getFile(ownerId, projectId, fileId) {
    await this.ensureSchema();
    const result = await this.pool.query(`SELECT * FROM ${this.schema}."stored_files"
      WHERE id=$1 AND owner_id=$2 AND project_id=$3`,
    [validId(fileId,"file ID"),validId(ownerId,"owner ID"),validId(projectId,"project ID")]);
    return mapFile(result.rows[0]);
  }
  async getFileWithStoredName(ownerId, projectId, fileId) {
    await this.ensureSchema();
    const result = await this.pool.query(`SELECT * FROM ${this.schema}."stored_files"
      WHERE id=$1 AND owner_id=$2 AND project_id=$3`,
    [validId(fileId,"file ID"),validId(ownerId,"owner ID"),validId(projectId,"project ID")]);
    const row=result.rows[0];
    return row ? { ...mapFile(row), storedName: row.stored_name } : null;
  }
  async listFiles(ownerId, projectId) {
    await this.ensureSchema();
    const result = await this.pool.query(`SELECT * FROM ${this.schema}."stored_files"
      WHERE owner_id=$1 AND project_id=$2 ORDER BY created_at DESC,id DESC`,
    [validId(ownerId,"owner ID"),validId(projectId,"project ID")]);
    return result.rows.map(mapFile);
  }
  async deleteFile(ownerId, projectId, fileId) {
    await this.ensureSchema();
    return this.transaction(async client => {
      const result = await client.query(`DELETE FROM ${this.schema}."stored_files"
        WHERE id=$1 AND owner_id=$2 AND project_id=$3 RETURNING stored_name`,
      [validId(fileId,"file ID"),validId(ownerId,"owner ID"),validId(projectId,"project ID")]);
      return result.rows[0] ? { success:true, storedName:result.rows[0].stored_name } : { success:false };
    });
  }
  async checkConnection() {
    try { await this.ensureSchema(); await this.pool.query("SELECT 1"); return {connected:true,provider:"BalaBase PostgreSQL File Metadata",version:"1.0.0"}; }
    catch { return {connected:false,provider:"BalaBase PostgreSQL File Metadata"}; }
  }
}

export class PostgresFileStorageQuota extends PostgresStoreBase {
  constructor(options = {}) {
    super(options);
    this.defaultMaxBytes=safeLimit(options.defaultMaxBytes ?? DEFAULT_FILE_STORAGE_QUOTA.maxBytes,"default maximum bytes");
    this.defaultMaxFiles=safeLimit(options.defaultMaxFiles ?? DEFAULT_FILE_STORAGE_QUOTA.maxFiles,"default maximum files");
    this.defaultOwnerMaxBytes=safeLimit(options.defaultOwnerMaxBytes ?? DEFAULT_OWNER_FILE_STORAGE_QUOTA.maxBytes,"default owner maximum bytes");
    this.defaultOwnerMaxFiles=safeLimit(options.defaultOwnerMaxFiles ?? DEFAULT_OWNER_FILE_STORAGE_QUOTA.maxFiles,"default owner maximum files");
    this.reservationTTLms=safeLimit(options.reservationTTLms ?? DEFAULT_RESERVATION_TTL_MS,"reservation lifetime");
  }
  async initializeSchema() {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schema}`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."project_file_quotas"(
        owner_id TEXT NOT NULL, project_id TEXT NOT NULL, max_bytes BIGINT NOT NULL,
        max_files BIGINT NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY(owner_id,project_id))`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."project_file_usage"(
        owner_id TEXT NOT NULL, project_id TEXT NOT NULL, used_bytes BIGINT NOT NULL DEFAULT 0,
        used_files BIGINT NOT NULL DEFAULT 0, reserved_bytes BIGINT NOT NULL DEFAULT 0,
        reserved_files BIGINT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY(owner_id,project_id))`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."owner_file_quotas"(
        owner_id TEXT PRIMARY KEY, max_bytes BIGINT NOT NULL, max_files BIGINT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL)`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."file_upload_reservations"(
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
        size BIGINT NOT NULL CHECK(size>0), created_at TIMESTAMPTZ NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL)`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_project
      ON ${this.schema}."file_upload_reservations"(owner_id,project_id)`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_expiry
      ON ${this.schema}."file_upload_reservations"(expires_at)`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}."file_upload_reservation_outcomes" (
      reservation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
      size BIGINT NOT NULL CHECK(size>0), outcome TEXT NOT NULL, resolved_at TIMESTAMPTZ NOT NULL
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}."file_operation_outbox" (
      id TEXT PRIMARY KEY, operation_type TEXT NOT NULL, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
      file_id TEXT NOT NULL, stored_name TEXT NOT NULL, size BIGINT NOT NULL CHECK(size>=0),
      release_quota BOOLEAN NOT NULL DEFAULT TRUE, reservation_id TEXT, status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, available_at TIMESTAMPTZ NOT NULL, lease_until TIMESTAMPTZ,
      lease_token TEXT, last_error TEXT, created_at TIMESTAMPTZ NOT NULL, completed_at TIMESTAMPTZ
    )`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_file_operation_outbox_available
      ON ${this.schema}."file_operation_outbox"(status,available_at,created_at)`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schema}."file_quota_releases" (
      operation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
      released_bytes BIGINT NOT NULL CHECK(released_bytes>=0), created_at TIMESTAMPTZ NOT NULL
    )`);
  }
  async ensureUsage(client, ownerId, projectId) {
    await client.query(`INSERT INTO ${this.schema}."project_file_usage"(owner_id,project_id,updated_at)
      VALUES($1,$2,NOW()) ON CONFLICT DO NOTHING`,[ownerId,projectId]);
  }
  async getQuota(ownerId,projectId) {
    await this.ensureSchema(); ownerId=validId(ownerId,"owner ID"); projectId=validId(projectId,"project ID");
    const r=await this.pool.query(`SELECT max_bytes,max_files,updated_at FROM ${this.schema}."project_file_quotas"
      WHERE owner_id=$1 AND project_id=$2`,[ownerId,projectId]);
    const x=r.rows[0]; return {ownerId,projectId,maxBytes:x?safeCounter(x.max_bytes, "byte quota"):this.defaultMaxBytes,
      maxFiles:x?safeCounter(x.max_files, "file quota"):this.defaultMaxFiles,updatedAt:x?.updated_at??null};
  }
  async setQuota(options, projectId, limits) {
    let ownerId,maxBytes,maxFiles;
    if(options&&typeof options==="object"){({ownerId,projectId,maxBytes,maxFiles}=options);}
    else {ownerId=options; maxBytes=limits?.maxBytes; maxFiles=limits?.maxFiles;}
    ownerId=validId(ownerId,"owner ID"); projectId=validId(projectId,"project ID");
    safeLimit(maxBytes,"maximum bytes"); safeLimit(maxFiles,"maximum files");
    await this.transaction(async c=>{
      await this.ensureUsage(c,ownerId,projectId);
      const u=(await c.query(`SELECT * FROM ${this.schema}."project_file_usage" WHERE owner_id=$1 AND project_id=$2 FOR UPDATE`,[ownerId,projectId])).rows[0];
      if(safeCounterTotal([u.used_bytes,u.reserved_bytes])>maxBytes||safeCounterTotal([u.used_files,u.reserved_files])>maxFiles)
        throw new FileStorageQuotaError("New quota is below current storage usage.","QUOTA_BELOW_USAGE");
      await c.query(`INSERT INTO ${this.schema}."project_file_quotas"(owner_id,project_id,max_bytes,max_files,updated_at)
        VALUES($1,$2,$3,$4,NOW()) ON CONFLICT(owner_id,project_id) DO UPDATE SET
        max_bytes=EXCLUDED.max_bytes,max_files=EXCLUDED.max_files,updated_at=NOW()`,[ownerId,projectId,maxBytes,maxFiles]);
    },ownerId);
    return this.getQuota(ownerId,projectId);
  }
  async getOwnerQuota(ownerId) {
    await this.ensureSchema(); ownerId=validId(ownerId,"owner ID");
    const r=await this.pool.query(`SELECT * FROM ${this.schema}."owner_file_quotas" WHERE owner_id=$1`,[ownerId]);
    const x=r.rows[0]; return {ownerId,maxBytes:x?safeCounter(x.max_bytes, "byte quota"):this.defaultOwnerMaxBytes,
      maxFiles:x?safeCounter(x.max_files, "file quota"):this.defaultOwnerMaxFiles,updatedAt:x?.updated_at??null};
  }
  async getOwnerUsage(ownerId) {
    await this.ensureSchema(); ownerId=validId(ownerId,"owner ID");
    const r=await this.pool.query(`SELECT COALESCE(SUM(used_bytes),0) used_bytes,
      COALESCE(SUM(used_files),0) used_files,COALESCE(SUM(reserved_bytes),0) reserved_bytes,
      COALESCE(SUM(reserved_files),0) reserved_files FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId]);
    const x=r.rows[0],q=await this.getOwnerQuota(ownerId), usedBytes=safeCounter(x.used_bytes, "used bytes"),
      usedFiles=safeCounter(x.used_files, "used files"),reservedBytes=safeCounter(x.reserved_bytes, "reserved bytes"),reservedFiles=safeCounter(x.reserved_files, "reserved files");
    return {ownerId,usedBytes,usedFiles,reservedBytes,reservedFiles,used_bytes:usedBytes,used_files:usedFiles,
      reserved_bytes:reservedBytes,reserved_files:reservedFiles,maxBytes:q.maxBytes,maxFiles:q.maxFiles,
      availableBytes:Math.max(0,q.maxBytes-safeCounterTotal([usedBytes,reservedBytes])),availableFiles:Math.max(0,q.maxFiles-safeCounterTotal([usedFiles,reservedFiles]))};
  }
  async setOwnerQuota(options,limits) {
    let ownerId,maxBytes,maxFiles;
    if(options&&typeof options==="object"){({ownerId,maxBytes,maxFiles}=options);}
    else {ownerId=options;maxBytes=limits?.maxBytes;maxFiles=limits?.maxFiles;}
    ownerId=validId(ownerId,"owner ID");safeLimit(maxBytes,"owner maximum bytes");safeLimit(maxFiles,"owner maximum files");
    await this.transaction(async c=>{
      const x=(await c.query(`SELECT COALESCE(SUM(used_bytes),0) used_bytes,COALESCE(SUM(used_files),0) used_files,
        COALESCE(SUM(reserved_bytes),0) reserved_bytes,COALESCE(SUM(reserved_files),0) reserved_files
        FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId])).rows[0];
      if(safeCounterTotal([x.used_bytes,x.reserved_bytes])>maxBytes||safeCounterTotal([x.used_files,x.reserved_files])>maxFiles)
        throw new FileStorageQuotaError("New owner quota is below current storage usage.","QUOTA_BELOW_USAGE");
      await c.query(`INSERT INTO ${this.schema}."owner_file_quotas"(owner_id,max_bytes,max_files,updated_at)
        VALUES($1,$2,$3,NOW()) ON CONFLICT(owner_id) DO UPDATE SET max_bytes=EXCLUDED.max_bytes,
        max_files=EXCLUDED.max_files,updated_at=NOW()`,[ownerId,maxBytes,maxFiles]);
    },ownerId);
    return this.getOwnerQuota(ownerId);
  }
  async getUsage(ownerId,projectId) {
    ownerId=validId(ownerId,"owner ID");projectId=validId(projectId,"project ID");
    await this.transaction(c=>this.ensureUsage(c,ownerId,projectId),ownerId);
    const r=await this.pool.query(`SELECT * FROM ${this.schema}."project_file_usage" WHERE owner_id=$1 AND project_id=$2`,[ownerId,projectId]);
    const x=r.rows[0],q=await this.getQuota(ownerId,projectId);
    const usedBytes=safeCounter(x.used_bytes, "used bytes"),usedFiles=safeCounter(x.used_files, "used files"),reservedBytes=safeCounter(x.reserved_bytes, "reserved bytes"),reservedFiles=safeCounter(x.reserved_files, "reserved files");
    return {ownerId,projectId,usedBytes,usedFiles,reservedBytes,reservedFiles,used_bytes:usedBytes,used_files:usedFiles,
      reserved_bytes:reservedBytes,reserved_files:reservedFiles,maxBytes:q.maxBytes,maxFiles:q.maxFiles,
      availableBytes:Math.max(0,q.maxBytes-safeCounterTotal([usedBytes,reservedBytes])),availableFiles:Math.max(0,q.maxFiles-safeCounterTotal([usedFiles,reservedFiles])),updatedAt:x.updated_at};
  }
  async reserveUpload(options,projectId,size) {
    let ownerId;if(options&&typeof options==="object"){({ownerId,projectId,size}=options);}else ownerId=options;
    ownerId=validId(ownerId,"owner ID");projectId=validId(projectId,"project ID");size=safeSize(size);
    const id=randomUUID(),createdAt=new Date(),expiresAt=new Date(createdAt.getTime()+this.reservationTTLms);
    await this.transaction(async c=>{
      await this.ensureUsage(c,ownerId,projectId);
      const u=(await c.query(`SELECT * FROM ${this.schema}."project_file_usage" WHERE owner_id=$1 AND project_id=$2 FOR UPDATE`,[ownerId,projectId])).rows[0];
      const p=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."project_file_quotas" WHERE owner_id=$1 AND project_id=$2`,[ownerId,projectId])).rows[0];
      const pb=p?safeCounter(p.max_bytes, "project byte quota"):this.defaultMaxBytes,pf=p?safeCounter(p.max_files, "project file quota"):this.defaultMaxFiles;
      if(safeCounterTotal([u.used_bytes,u.reserved_bytes,size])>pb) throw new FileStorageQuotaError("Project storage byte quota exceeded.","STORAGE_QUOTA_EXCEEDED");
      if(safeCounterTotal([u.used_files,u.reserved_files,1])>pf) throw new FileStorageQuotaError("Project file count quota exceeded.","FILE_COUNT_QUOTA_EXCEEDED");
      const own=(await c.query(`SELECT COALESCE(SUM(used_bytes+reserved_bytes),0) bytes,
        COALESCE(SUM(used_files+reserved_files),0) files FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId])).rows[0];
      const oq=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."owner_file_quotas" WHERE owner_id=$1`,[ownerId])).rows[0];
      if(safeCounterTotal([own.bytes,size])>(oq?safeCounter(oq.max_bytes, "owner byte quota"):this.defaultOwnerMaxBytes))
        throw new FileStorageQuotaError("Owner-wide storage quota exceeded.","OWNER_STORAGE_QUOTA_EXCEEDED");
      if(safeCounterTotal([own.files,1])>(oq?safeCounter(oq.max_files, "owner file quota"):this.defaultOwnerMaxFiles))
        throw new FileStorageQuotaError("Owner-wide file count quota exceeded.","OWNER_FILE_COUNT_QUOTA_EXCEEDED");
      await c.query(`INSERT INTO ${this.schema}."file_upload_reservations"(id,owner_id,project_id,size,created_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6)`,[id,ownerId,projectId,size,createdAt.toISOString(),expiresAt.toISOString()]);
      await c.query(`UPDATE ${this.schema}."project_file_usage" SET reserved_bytes=reserved_bytes+$1,
        reserved_files=reserved_files+1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3`,[size,ownerId,projectId]);
    },ownerId);
    return {id,reservationId:id,ownerId,projectId,size,createdAt:createdAt.toISOString(),expiresAt:expiresAt.toISOString(),success:true};
  }
  async cleanupExpiredReservations() {
    await this.ensureSchema(); const now=new Date().toISOString();
    const expired=(await this.pool.query(`SELECT DISTINCT owner_id FROM ${this.schema}."file_upload_reservations" WHERE expires_at<=$1`,[now])).rows;
    let count=0;
    for(const {owner_id} of expired) count+=await this.transaction(async c=>{
      const rows=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservations"
        WHERE owner_id=$1 AND expires_at<=$2 FOR UPDATE`,[owner_id,now])).rows;
      for(const r of rows){
        const u=await c.query(`UPDATE ${this.schema}."project_file_usage" SET reserved_bytes=reserved_bytes-$1,
          reserved_files=reserved_files-1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3
          AND reserved_bytes>=$1 AND reserved_files>=1`,[safeCounter(r.size, "reservation size"),r.owner_id,r.project_id]);
        if(u.rowCount!==1) throw new FileStorageQuotaError("Expired reservation usage is inconsistent.","INVALID_RESERVATION_USAGE");
        await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[r.id]);
      } return rows.length;
    },owner_id);
    return {success:true,expiredReservations:count,cleanedReservations:count};
  }
  async commitUpload(reservationId) {
    reservationId=validId(reservationId,"reservation ID"); await this.ensureSchema();
    const found=(await this.pool.query(`SELECT owner_id FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId])).rows[0];
    if(!found) throw new FileStorageQuotaError("Upload reservation does not exist or has expired.","RESERVATION_NOT_FOUND");
    await this.cleanupExpiredReservations();
    return this.transaction(async c=>{
      const r=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservations" WHERE id=$1 FOR UPDATE`,[reservationId])).rows[0];
      if(!r) throw new FileStorageQuotaError("Upload reservation does not exist or has expired.","RESERVATION_NOT_FOUND");
      if(new Date(r.expires_at).getTime()<=Date.now()) throw new FileStorageQuotaError("Upload reservation has expired.","RESERVATION_NOT_FOUND");
      const n=safeCounter(r.size, "reservation size"),u=await c.query(`UPDATE ${this.schema}."project_file_usage" SET
        reserved_bytes=reserved_bytes-$1,reserved_files=reserved_files-1,used_bytes=used_bytes+$1,
        used_files=used_files+1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3 AND reserved_bytes>=$1 AND reserved_files>=1`,
      [n,r.owner_id,r.project_id]);
      if(u.rowCount!==1) throw new FileStorageQuotaError("Reservation usage could not be committed.","INVALID_RESERVATION_USAGE");
      await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId]);
      return {success:true,ownerId:r.owner_id,projectId:r.project_id,size:n};
    },found.owner_id);
  }
  async cancelUpload(reservationId) {
    reservationId=validId(reservationId,"reservation ID");await this.ensureSchema();
    const f=(await this.pool.query(`SELECT owner_id FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId])).rows[0];
    if(!f) throw new FileStorageQuotaError("Upload reservation does not exist.","RESERVATION_NOT_FOUND");
    return this.transaction(async c=>{
      const r=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservations" WHERE id=$1 FOR UPDATE`,[reservationId])).rows[0];
      if(!r) throw new FileStorageQuotaError("Upload reservation does not exist.","RESERVATION_NOT_FOUND");
      const u=await c.query(`UPDATE ${this.schema}."project_file_usage" SET reserved_bytes=reserved_bytes-$1,
        reserved_files=reserved_files-1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3 AND reserved_bytes>=$1 AND reserved_files>=1`,
      [safeCounter(r.size, "reservation size"),r.owner_id,r.project_id]);
      if(u.rowCount!==1) throw new FileStorageQuotaError("Reservation usage could not be cancelled.","INVALID_RESERVATION_USAGE");
      await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId]);return {success:true};
    },f.owner_id);
  }
  async releaseStorage(options,projectId,size) {
    let ownerId;if(options&&typeof options==="object"){({ownerId,projectId,size}=options);}else ownerId=options;
    ownerId=validId(ownerId,"owner ID");projectId=validId(projectId,"project ID");size=safeSize(size);
    return this.transaction(async c=>{
      await this.ensureUsage(c,ownerId,projectId);
      const r=await c.query(`UPDATE ${this.schema}."project_file_usage" SET used_bytes=used_bytes-$1,
        used_files=used_files-1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3
        AND used_bytes>=$1 AND used_files>=1`,[size,ownerId,projectId]);
      if(r.rowCount!==1) throw new FileStorageQuotaError("Storage usage cannot be reduced below zero.","INVALID_USAGE_RELEASE");
      return {success:true,releasedBytes:size};
    },ownerId);
  }
  async reconcileProjectUsage(options) {
    if(!options||typeof options!=="object"||Array.isArray(options)) throw new FileStorageQuotaError("Valid reconciliation details are required.","INVALID_RECONCILIATION");
    const ownerId=validId(options.ownerId,"owner ID"),projectId=validId(options.projectId,"project ID"),
      usedBytes=options.usedBytes,usedFiles=options.usedFiles;
    if(!Number.isSafeInteger(usedBytes)||usedBytes<0||!Number.isSafeInteger(usedFiles)||usedFiles<0)
      throw new FileStorageQuotaError("Reconciled usage must contain non-negative safe integers.","INVALID_RECONCILIATION");
    await this.transaction(async c=>{
      await this.ensureUsage(c,ownerId,projectId);
      const current=(await c.query(`SELECT * FROM ${this.schema}."project_file_usage" WHERE owner_id=$1 AND project_id=$2 FOR UPDATE`,[ownerId,projectId])).rows[0];
      const p=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."project_file_quotas" WHERE owner_id=$1 AND project_id=$2`,[ownerId,projectId])).rows[0];
      const maxB=p?safeCounter(p.max_bytes, "project byte quota"):this.defaultMaxBytes,maxF=p?safeCounter(p.max_files, "project file quota"):this.defaultMaxFiles;
      if(safeCounterTotal([usedBytes,current.reserved_bytes])>maxB||safeCounterTotal([usedFiles,current.reserved_files])>maxF)
        throw new FileStorageQuotaError("Reconciled usage exceeds the project quota.","INVALID_RECONCILIATION");
      const all=(await c.query(`SELECT COALESCE(SUM(used_bytes),0) b,COALESCE(SUM(used_files),0) f,
        COALESCE(SUM(reserved_bytes),0) rb,COALESCE(SUM(reserved_files),0) rf FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId])).rows[0];
      const oq=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."owner_file_quotas" WHERE owner_id=$1`,[ownerId])).rows[0];
      if(safeCounterSumDifference([all.b,usedBytes,all.rb],[current.used_bytes],"owner byte usage")>(oq?safeCounter(oq.max_bytes, "owner byte quota"):this.defaultOwnerMaxBytes)||
        safeCounterSumDifference([all.f,usedFiles,all.rf],[current.used_files],"owner file usage")>(oq?safeCounter(oq.max_files, "owner file quota"):this.defaultOwnerMaxFiles))
        throw new FileStorageQuotaError("Reconciled usage exceeds the owner quota.","INVALID_RECONCILIATION");
      await c.query(`UPDATE ${this.schema}."project_file_usage" SET used_bytes=$1,used_files=$2,updated_at=NOW()
        WHERE owner_id=$3 AND project_id=$4`,[usedBytes,usedFiles,ownerId,projectId]);
    },ownerId);
    return this.getUsage(ownerId,projectId);
  }
  async checkConnection() { try { await this.ensureSchema(); await this.pool.query("SELECT 1"); return true; } catch { return false; } }
}
