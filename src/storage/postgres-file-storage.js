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
const mapFile = row => row ? ({
  id: row.id, ownerId: row.owner_id, projectId: row.project_id,
  name: row.original_name, contentType: row.content_type,
  size: Number(row.size), createdAt: row.created_at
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
    return runPostgresWriteTransaction({
      pool: this.pool,
      schemaName: this.schemaName,
      callback: async client => {
        if (ownerId) {
          // Serialize all quota mutations for an owner, including absent-row creation.
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [ownerId]);
        }
        return callback(client);
      }
    });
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
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."file_operation_outbox" (
        id TEXT PRIMARY KEY, operation_type TEXT NOT NULL CHECK(operation_type='delete_file'),
        owner_id TEXT NOT NULL, project_id TEXT NOT NULL, file_id TEXT NOT NULL,
        stored_name TEXT NOT NULL, size BIGINT NOT NULL CHECK(size>0),
        release_quota BOOLEAN NOT NULL DEFAULT TRUE, reservation_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','completed')),
        attempts INTEGER NOT NULL DEFAULT 0, available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        lease_until TIMESTAMPTZ, lease_token TEXT, last_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ
      )`);
    await this.pool.query(`ALTER TABLE ${this.schema}."file_operation_outbox"
      ADD COLUMN IF NOT EXISTS lease_token TEXT`);
    await this.pool.query(`ALTER TABLE ${this.schema}."file_operation_outbox"
      ADD COLUMN IF NOT EXISTS release_quota BOOLEAN NOT NULL DEFAULT TRUE`);
    await this.pool.query(`ALTER TABLE ${this.schema}."file_operation_outbox"
      ADD COLUMN IF NOT EXISTS reservation_id TEXT`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_file_operation_outbox_ready
      ON ${this.schema}."file_operation_outbox"(status,available_at,lease_until)`);
  }
  async insertFile(file) {
    return this.transaction(async client => {
      const result = await client.query(`
        INSERT INTO ${this.schema}."stored_files"
        (id, owner_id, project_id, original_name, stored_name, content_type, size, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
      `, [file.id, validId(file.ownerId,"owner ID"), validId(file.projectId,"project ID"),
        file.originalName, file.storedName, file.contentType, file.size, file.createdAt]);
      return mapFile(result.rows[0]);
    });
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
  async deleteFile(ownerId, projectId, fileId, {releaseQuota=true,reservationId=null}={}) {
    if(typeof releaseQuota!=="boolean") throw new TypeError("releaseQuota must be a boolean.");
    if(reservationId!==null&&(typeof reservationId!=="string"||!reservationId.trim())) throw new TypeError("Invalid reservation ID.");
    await this.ensureSchema();
    return this.transaction(async client => {
      const result = await client.query(`DELETE FROM ${this.schema}."stored_files"
        WHERE id=$1 AND owner_id=$2 AND project_id=$3
        RETURNING id,owner_id,project_id,stored_name,size`,
      [validId(fileId,"file ID"),validId(ownerId,"owner ID"),validId(projectId,"project ID")]);
      const row=result.rows[0];
      if(!row) return {success:false};
      const operationId=randomUUID();
      await client.query(`INSERT INTO ${this.schema}."file_operation_outbox"
        (id,operation_type,owner_id,project_id,file_id,stored_name,size,release_quota,reservation_id)
        VALUES($1,'delete_file',$2,$3,$4,$5,$6,$7,$8)`,
      [operationId,row.owner_id,row.project_id,row.id,row.stored_name,Number(row.size),releaseQuota,reservationId]);
      return {success:true,operationId,cleanupQueued:true,storedName:row.stored_name,size:Number(row.size)};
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
      CREATE TABLE IF NOT EXISTS ${this.schema}."file_quota_releases"(
        operation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
        released_bytes BIGINT NOT NULL CHECK(released_bytes>0), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."file_upload_reservations"(
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
        size BIGINT NOT NULL CHECK(size>0), created_at TIMESTAMPTZ NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL)`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${this.schema}."file_upload_reservation_outcomes"(
        reservation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
        size BIGINT NOT NULL CHECK(size>0),
        outcome TEXT NOT NULL CHECK(outcome IN ('committed','cancelled','expired')),
        resolved_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_project
      ON ${this.schema}."file_upload_reservations"(owner_id,project_id)`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_expiry
      ON ${this.schema}."file_upload_reservations"(expires_at)`);
  }
  async ensureUsage(client, ownerId, projectId) {
    await client.query(`INSERT INTO ${this.schema}."project_file_usage"(owner_id,project_id,updated_at)
      VALUES($1,$2,NOW()) ON CONFLICT DO NOTHING`,[ownerId,projectId]);
  }
  async getQuota(ownerId,projectId) {
    await this.ensureSchema(); ownerId=validId(ownerId,"owner ID"); projectId=validId(projectId,"project ID");
    const r=await this.pool.query(`SELECT max_bytes,max_files,updated_at FROM ${this.schema}."project_file_quotas"
      WHERE owner_id=$1 AND project_id=$2`,[ownerId,projectId]);
    const x=r.rows[0]; return {ownerId,projectId,maxBytes:x?Number(x.max_bytes):this.defaultMaxBytes,
      maxFiles:x?Number(x.max_files):this.defaultMaxFiles,updatedAt:x?.updated_at??null};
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
      if(Number(u.used_bytes)+Number(u.reserved_bytes)>maxBytes||Number(u.used_files)+Number(u.reserved_files)>maxFiles)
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
    const x=r.rows[0]; return {ownerId,maxBytes:x?Number(x.max_bytes):this.defaultOwnerMaxBytes,
      maxFiles:x?Number(x.max_files):this.defaultOwnerMaxFiles,updatedAt:x?.updated_at??null};
  }
  async getOwnerUsage(ownerId) {
    await this.ensureSchema(); ownerId=validId(ownerId,"owner ID");
    const r=await this.pool.query(`SELECT COALESCE(SUM(used_bytes),0) used_bytes,
      COALESCE(SUM(used_files),0) used_files,COALESCE(SUM(reserved_bytes),0) reserved_bytes,
      COALESCE(SUM(reserved_files),0) reserved_files FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId]);
    const x=r.rows[0],q=await this.getOwnerQuota(ownerId), usedBytes=Number(x.used_bytes),
      usedFiles=Number(x.used_files),reservedBytes=Number(x.reserved_bytes),reservedFiles=Number(x.reserved_files);
    return {ownerId,usedBytes,usedFiles,reservedBytes,reservedFiles,used_bytes:usedBytes,used_files:usedFiles,
      reserved_bytes:reservedBytes,reserved_files:reservedFiles,maxBytes:q.maxBytes,maxFiles:q.maxFiles,
      availableBytes:Math.max(0,q.maxBytes-usedBytes-reservedBytes),availableFiles:Math.max(0,q.maxFiles-usedFiles-reservedFiles)};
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
      if(Number(x.used_bytes)+Number(x.reserved_bytes)>maxBytes||Number(x.used_files)+Number(x.reserved_files)>maxFiles)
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
    const usedBytes=Number(x.used_bytes),usedFiles=Number(x.used_files),reservedBytes=Number(x.reserved_bytes),reservedFiles=Number(x.reserved_files);
    return {ownerId,projectId,usedBytes,usedFiles,reservedBytes,reservedFiles,used_bytes:usedBytes,used_files:usedFiles,
      reserved_bytes:reservedBytes,reserved_files:reservedFiles,maxBytes:q.maxBytes,maxFiles:q.maxFiles,
      availableBytes:Math.max(0,q.maxBytes-usedBytes-reservedBytes),availableFiles:Math.max(0,q.maxFiles-usedFiles-reservedFiles),updatedAt:x.updated_at};
  }
  async reserveUpload(options,projectId,size) {
    let ownerId;if(options&&typeof options==="object"){({ownerId,projectId,size}=options);}else ownerId=options;
    ownerId=validId(ownerId,"owner ID");projectId=validId(projectId,"project ID");size=safeSize(size);
    const id=randomUUID(),createdAt=new Date(),expiresAt=new Date(createdAt.getTime()+this.reservationTTLms);
    await this.transaction(async c=>{
      await this.ensureUsage(c,ownerId,projectId);
      const u=(await c.query(`SELECT * FROM ${this.schema}."project_file_usage" WHERE owner_id=$1 AND project_id=$2 FOR UPDATE`,[ownerId,projectId])).rows[0];
      const p=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."project_file_quotas" WHERE owner_id=$1 AND project_id=$2`,[ownerId,projectId])).rows[0];
      const pb=p?Number(p.max_bytes):this.defaultMaxBytes,pf=p?Number(p.max_files):this.defaultMaxFiles;
      if(Number(u.used_bytes)+Number(u.reserved_bytes)+size>pb) throw new FileStorageQuotaError("Project storage byte quota exceeded.","STORAGE_QUOTA_EXCEEDED");
      if(Number(u.used_files)+Number(u.reserved_files)+1>pf) throw new FileStorageQuotaError("Project file count quota exceeded.","FILE_COUNT_QUOTA_EXCEEDED");
      const own=(await c.query(`SELECT COALESCE(SUM(used_bytes+reserved_bytes),0) bytes,
        COALESCE(SUM(used_files+reserved_files),0) files FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId])).rows[0];
      const oq=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."owner_file_quotas" WHERE owner_id=$1`,[ownerId])).rows[0];
      if(Number(own.bytes)+size>(oq?Number(oq.max_bytes):this.defaultOwnerMaxBytes))
        throw new FileStorageQuotaError("Owner-wide storage quota exceeded.","OWNER_STORAGE_QUOTA_EXCEEDED");
      if(Number(own.files)+1>(oq?Number(oq.max_files):this.defaultOwnerMaxFiles))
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
          AND reserved_bytes>=$1 AND reserved_files>=1`,[Number(r.size),r.owner_id,r.project_id]);
        if(u.rowCount!==1) throw new FileStorageQuotaError("Expired reservation usage is inconsistent.","INVALID_RESERVATION_USAGE");
        await c.query(`INSERT INTO ${this.schema}."file_upload_reservation_outcomes"
          (reservation_id,owner_id,project_id,size,outcome) VALUES($1,$2,$3,$4,'expired')
          ON CONFLICT(reservation_id) DO NOTHING`,[r.id,r.owner_id,r.project_id,Number(r.size)]);
        await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[r.id]);
      } return rows.length;
    },owner_id);
    return {success:true,expiredReservations:count,cleanedReservations:count};
  }
  async commitUpload(reservationId, options = {}) {
    reservationId=validId(reservationId,"reservation ID"); await this.ensureSchema();
    const fileMetadata = options?.fileMetadata ?? null;
    if (fileMetadata !== null) {
      if (typeof fileMetadata !== "object" || Array.isArray(fileMetadata) ||
          typeof fileMetadata.id !== "string" || !fileMetadata.id.trim() ||
          typeof fileMetadata.ownerId !== "string" || !fileMetadata.ownerId.trim() ||
          typeof fileMetadata.projectId !== "string" || !fileMetadata.projectId.trim() ||
          typeof fileMetadata.name !== "string" || !fileMetadata.name.trim() ||
          typeof fileMetadata.storedName !== "string" || !fileMetadata.storedName.trim() ||
          typeof fileMetadata.contentType !== "string" ||
          !Number.isSafeInteger(fileMetadata.size) || fileMetadata.size < 1 ||
          typeof fileMetadata.createdAt !== "string" ||
          !Number.isFinite(Date.parse(fileMetadata.createdAt))) {
        throw new FileStorageQuotaError("Pending file metadata is invalid.", "INVALID_FILE_METADATA");
      }
    }
    const found=(await this.pool.query(`SELECT owner_id FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId])).rows[0];
    if(!found) {
      const prior=(await this.pool.query(`SELECT outcome,owner_id,project_id,size FROM ${this.schema}."file_upload_reservation_outcomes" WHERE reservation_id=$1`,[reservationId])).rows[0];
      if(prior?.outcome==="committed") return {success:true,alreadyCommitted:true,outcome:"committed",ownerId:prior.owner_id,projectId:prior.project_id,size:Number(prior.size)};
      throw new FileStorageQuotaError("Upload reservation does not exist or has expired.","RESERVATION_NOT_FOUND");
    }
    await this.cleanupExpiredReservations();
    return this.transaction(async c=>{
      const r=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservations" WHERE id=$1 FOR UPDATE`,[reservationId])).rows[0];
      if(!r) {
        const prior=(await c.query(`SELECT outcome,owner_id,project_id,size FROM ${this.schema}."file_upload_reservation_outcomes" WHERE reservation_id=$1`,[reservationId])).rows[0];
        if(prior?.outcome==="committed") return {success:true,alreadyCommitted:true,outcome:"committed",ownerId:prior.owner_id,projectId:prior.project_id,size:Number(prior.size)};
        throw new FileStorageQuotaError("Upload reservation does not exist or has expired.","RESERVATION_NOT_FOUND");
      }
      if(new Date(r.expires_at).getTime()<=Date.now()) throw new FileStorageQuotaError("Upload reservation has expired.","RESERVATION_NOT_FOUND");
      const n=Number(r.size);
      if (fileMetadata) {
        if (fileMetadata.ownerId !== r.owner_id ||
            fileMetadata.projectId !== r.project_id ||
            fileMetadata.size !== n) {
          throw new FileStorageQuotaError("File metadata does not match the active quota reservation.", "FILE_RESERVATION_MISMATCH");
        }
        await c.query(`INSERT INTO ${this.schema}."stored_files"
          (id,owner_id,project_id,original_name,stored_name,content_type,size,created_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [fileMetadata.id,fileMetadata.ownerId,fileMetadata.projectId,fileMetadata.name,
          fileMetadata.storedName,fileMetadata.contentType,fileMetadata.size,fileMetadata.createdAt]);
      }
      const u=await c.query(`UPDATE ${this.schema}."project_file_usage" SET
        reserved_bytes=reserved_bytes-$1,reserved_files=reserved_files-1,used_bytes=used_bytes+$1,
        used_files=used_files+1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3 AND reserved_bytes>=$1 AND reserved_files>=1`,
      [n,r.owner_id,r.project_id]);
      if(u.rowCount!==1) throw new FileStorageQuotaError("Reservation usage could not be committed.","INVALID_RESERVATION_USAGE");
      await c.query(`INSERT INTO ${this.schema}."file_upload_reservation_outcomes"
        (reservation_id,owner_id,project_id,size,outcome) VALUES($1,$2,$3,$4,'committed')
        ON CONFLICT(reservation_id) DO NOTHING`,[reservationId,r.owner_id,r.project_id,n]);
      await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId]);
      return {success:true,ownerId:r.owner_id,projectId:r.project_id,size:n,outcome:"committed"};
    },found.owner_id);
  }
  async deleteFileAndQueueCleanup({ownerId,projectId,fileId}={}) {
    ownerId=validId(ownerId,"owner ID");
    projectId=validId(projectId,"project ID");
    fileId=validId(fileId,"file ID");
    await this.ensureSchema();
    const operationId=randomUUID();
    return this.transaction(async client=>{
      const file=(await client.query(`SELECT id,owner_id,project_id,stored_name,size
        FROM ${this.schema}."stored_files"
        WHERE id=$1 AND owner_id=$2 AND project_id=$3
        FOR UPDATE`,[fileId,ownerId,projectId])).rows[0];
      if(!file) return {success:false};
      const size=Number(file.size);
      if(!Number.isSafeInteger(size)||size<1) {
        throw new FileStorageQuotaError("Stored file size is invalid.","INVALID_FILE_SIZE");
      }
      await this.ensureUsage(client,ownerId,projectId);
      const usage=await client.query(`UPDATE ${this.schema}."project_file_usage"
        SET used_bytes=used_bytes-$1,used_files=used_files-1,updated_at=NOW()
        WHERE owner_id=$2 AND project_id=$3 AND used_bytes>=$1 AND used_files>=1`,
      [size,ownerId,projectId]);
      if(usage.rowCount!==1) {
        throw new FileStorageQuotaError("File metadata and quota usage are inconsistent.","INVALID_USAGE_RELEASE");
      }
      const deleted=await client.query(`DELETE FROM ${this.schema}."stored_files"
        WHERE id=$1 AND owner_id=$2 AND project_id=$3`,
      [fileId,ownerId,projectId]);
      if(deleted.rowCount!==1) {
        throw new FileStorageQuotaError("File metadata changed during atomic deletion.","FILE_DELETE_CONFLICT");
      }
      await client.query(`INSERT INTO ${this.schema}."file_operation_outbox"
        (id,operation_type,owner_id,project_id,file_id,stored_name,size,release_quota)
        VALUES($1,'delete_file',$2,$3,$4,$5,$6,FALSE)`,
      [operationId,ownerId,projectId,fileId,file.stored_name,size]);
      return {success:true,operationId,cleanupQueued:true,size};
    },ownerId);
  }
  async cancelUpload(reservationId) {
    reservationId=validId(reservationId,"reservation ID");await this.ensureSchema();
    const f=(await this.pool.query(`SELECT owner_id FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId])).rows[0];
    if(!f) {
      const prior=(await this.pool.query(`SELECT outcome FROM ${this.schema}."file_upload_reservation_outcomes" WHERE reservation_id=$1`,[reservationId])).rows[0];
      if(prior?.outcome==="cancelled"||prior?.outcome==="expired") return {success:true,alreadyResolved:true,outcome:prior.outcome};
      if(prior?.outcome==="committed") throw new FileStorageQuotaError("Upload reservation was already committed.","RESERVATION_ALREADY_COMMITTED");
      throw new FileStorageQuotaError("Upload reservation does not exist.","RESERVATION_NOT_FOUND");
    }
    return this.transaction(async c=>{
      const r=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservations" WHERE id=$1 FOR UPDATE`,[reservationId])).rows[0];
      if(!r) {
        const prior=(await c.query(`SELECT outcome FROM ${this.schema}."file_upload_reservation_outcomes" WHERE reservation_id=$1`,[reservationId])).rows[0];
        if(prior?.outcome==="cancelled"||prior?.outcome==="expired") return {success:true,alreadyResolved:true,outcome:prior.outcome};
        if(prior?.outcome==="committed") throw new FileStorageQuotaError("Upload reservation was already committed.","RESERVATION_ALREADY_COMMITTED");
        throw new FileStorageQuotaError("Upload reservation does not exist.","RESERVATION_NOT_FOUND");
      }
      const u=await c.query(`UPDATE ${this.schema}."project_file_usage" SET reserved_bytes=reserved_bytes-$1,
        reserved_files=reserved_files-1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3 AND reserved_bytes>=$1 AND reserved_files>=1`,
      [Number(r.size),r.owner_id,r.project_id]);
      if(u.rowCount!==1) throw new FileStorageQuotaError("Reservation usage could not be cancelled.","INVALID_RESERVATION_USAGE");
      await c.query(`INSERT INTO ${this.schema}."file_upload_reservation_outcomes"
        (reservation_id,owner_id,project_id,size,outcome) VALUES($1,$2,$3,$4,'cancelled')
        ON CONFLICT(reservation_id) DO NOTHING`,[reservationId,r.owner_id,r.project_id,Number(r.size)]);
      await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId]);return {success:true,outcome:"cancelled"};
    },f.owner_id);
  }
  async rollbackUpload({reservationId,operationId}={}) {
    reservationId=validId(reservationId,"reservation ID");
    operationId=validId(operationId,"rollback operation ID");
    await this.ensureSchema();
    const owner=(await this.pool.query(`SELECT owner_id FROM ${this.schema}."file_upload_reservations" WHERE id=$1
      UNION SELECT owner_id FROM ${this.schema}."file_upload_reservation_outcomes" WHERE reservation_id=$1 LIMIT 1`,[reservationId])).rows[0];
    if(!owner) throw new FileStorageQuotaError("Reservation outcome is unavailable; refusing to guess quota state.","RESERVATION_OUTCOME_UNKNOWN");
    return this.transaction(async c=>{
      const active=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservations" WHERE id=$1 FOR UPDATE`,[reservationId])).rows[0];
      if(active) {
        const u=await c.query(`UPDATE ${this.schema}."project_file_usage" SET reserved_bytes=reserved_bytes-$1,
          reserved_files=reserved_files-1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3
          AND reserved_bytes>=$1 AND reserved_files>=1`,[Number(active.size),active.owner_id,active.project_id]);
        if(u.rowCount!==1) throw new FileStorageQuotaError("Reserved usage is inconsistent.","INVALID_RESERVATION_USAGE");
        await c.query(`INSERT INTO ${this.schema}."file_upload_reservation_outcomes"
          (reservation_id,owner_id,project_id,size,outcome) VALUES($1,$2,$3,$4,'cancelled')
          ON CONFLICT(reservation_id) DO NOTHING`,[reservationId,active.owner_id,active.project_id,Number(active.size)]);
        await c.query(`DELETE FROM ${this.schema}."file_upload_reservations" WHERE id=$1`,[reservationId]);
        return {success:true,outcome:"cancelled",operationId};
      }
      const outcome=(await c.query(`SELECT * FROM ${this.schema}."file_upload_reservation_outcomes"
        WHERE reservation_id=$1 FOR UPDATE`,[reservationId])).rows[0];
      if(!outcome) throw new FileStorageQuotaError("Reservation outcome is unavailable; refusing to guess quota state.","RESERVATION_OUTCOME_UNKNOWN");
      if(outcome.outcome!=="committed") return {success:true,outcome:outcome.outcome,operationId};
      const inserted=await c.query(`INSERT INTO ${this.schema}."file_quota_releases"
        (operation_id,owner_id,project_id,released_bytes) VALUES($1,$2,$3,$4)
        ON CONFLICT(operation_id) DO NOTHING RETURNING operation_id`,
      [operationId,outcome.owner_id,outcome.project_id,Number(outcome.size)]);
      if(inserted.rowCount===0) {
        const prior=(await c.query(`SELECT owner_id,project_id,released_bytes FROM ${this.schema}."file_quota_releases" WHERE operation_id=$1`,[operationId])).rows[0];
        if(!prior||prior.owner_id!==outcome.owner_id||prior.project_id!==outcome.project_id||Number(prior.released_bytes)!==Number(outcome.size))
          throw new FileStorageQuotaError("Rollback operation ID conflicts with prior use.","RELEASE_OPERATION_CONFLICT");
        return {success:true,alreadyReleased:true,outcome:"committed",operationId};
      }
      const released=await c.query(`UPDATE ${this.schema}."project_file_usage" SET used_bytes=used_bytes-$1,
        used_files=used_files-1,updated_at=NOW() WHERE owner_id=$2 AND project_id=$3
        AND used_bytes>=$1 AND used_files>=1`,[Number(outcome.size),outcome.owner_id,outcome.project_id]);
      if(released.rowCount!==1) throw new FileStorageQuotaError("Committed quota usage cannot be safely released.","INVALID_USAGE_RELEASE");
      return {success:true,outcome:"committed",releasedBytes:Number(outcome.size),operationId};
    },owner.owner_id);
  }
  async releaseStorage(options,projectId,size) {
    let ownerId,operationId;
    if(options&&typeof options==="object"){({ownerId,projectId,size,operationId}=options);}else ownerId=options;
    ownerId=validId(ownerId,"owner ID");projectId=validId(projectId,"project ID");size=safeSize(size);
    if(typeof operationId!=="string"||!operationId.trim())
      throw new FileStorageQuotaError("An idempotency operation ID is required.","INVALID_RELEASE_OPERATION");
    operationId=validId(operationId,"release operation ID");
    return this.transaction(async c=>{
      await this.ensureUsage(c,ownerId,projectId);
      const inserted=await c.query(`INSERT INTO ${this.schema}."file_quota_releases"
        (operation_id,owner_id,project_id,released_bytes) VALUES($1,$2,$3,$4)
        ON CONFLICT(operation_id) DO NOTHING RETURNING operation_id`,
      [operationId,ownerId,projectId,size]);
      if(inserted.rowCount===0) {
        const prior=(await c.query(`SELECT owner_id,project_id,released_bytes
          FROM ${this.schema}."file_quota_releases" WHERE operation_id=$1`,[operationId])).rows[0];
        if(!prior||prior.owner_id!==ownerId||prior.project_id!==projectId||Number(prior.released_bytes)!==size)
          throw new FileStorageQuotaError("Release operation ID was reused with different details.","RELEASE_OPERATION_CONFLICT");
        return {success:true,alreadyReleased:true,releasedBytes:size};
      }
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
      const maxB=p?Number(p.max_bytes):this.defaultMaxBytes,maxF=p?Number(p.max_files):this.defaultMaxFiles;
      if(usedBytes+Number(current.reserved_bytes)>maxB||usedFiles+Number(current.reserved_files)>maxF)
        throw new FileStorageQuotaError("Reconciled usage exceeds the project quota.","INVALID_RECONCILIATION");
      const all=(await c.query(`SELECT COALESCE(SUM(used_bytes),0) b,COALESCE(SUM(used_files),0) f,
        COALESCE(SUM(reserved_bytes),0) rb,COALESCE(SUM(reserved_files),0) rf FROM ${this.schema}."project_file_usage" WHERE owner_id=$1`,[ownerId])).rows[0];
      const oq=(await c.query(`SELECT max_bytes,max_files FROM ${this.schema}."owner_file_quotas" WHERE owner_id=$1`,[ownerId])).rows[0];
      if(Number(all.b)-Number(current.used_bytes)+usedBytes+Number(all.rb)>(oq?Number(oq.max_bytes):this.defaultOwnerMaxBytes)||
        Number(all.f)-Number(current.used_files)+usedFiles+Number(all.rf)>(oq?Number(oq.max_files):this.defaultOwnerMaxFiles))
        throw new FileStorageQuotaError("Reconciled usage exceeds the owner quota.","INVALID_RECONCILIATION");
      await c.query(`UPDATE ${this.schema}."project_file_usage" SET used_bytes=$1,used_files=$2,updated_at=NOW()
        WHERE owner_id=$3 AND project_id=$4`,[usedBytes,usedFiles,ownerId,projectId]);
    },ownerId);
    return this.getUsage(ownerId,projectId);
  }
  async checkConnection() { try { await this.ensureSchema(); await this.pool.query("SELECT 1"); return true; } catch { return false; } }
}
