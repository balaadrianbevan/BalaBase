/*
 * BALABASE POSTGRESQL FILE STORAGE BACKUP AND RESTORE
 * Snapshots and restores the PostgreSQL file metadata/quota tables.
 * Restore is isolated to a new schema and never overwrites a source schema.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { PostgresFileMetadataStore, PostgresFileStorageQuota } from "./postgres-file-storage.js";
import {
  ensurePostgresCommitLedger,
  readPostgresFirstCommittedWriteAfter
} from "./postgres-commit-ledger.js";

const TABLES = Object.freeze({
  stored_files: ["id","owner_id","project_id","original_name","stored_name","content_type","size","created_at"],
  project_file_quotas: ["owner_id","project_id","max_bytes","max_files","updated_at"],
  project_file_usage: ["owner_id","project_id","used_bytes","used_files","reserved_bytes","reserved_files","updated_at"],
  owner_file_quotas: ["owner_id","max_bytes","max_files","updated_at"],
  file_upload_reservations: ["id","owner_id","project_id","size","created_at","expires_at"],
  file_upload_reservation_outcomes: ["reservation_id","owner_id","project_id","size","outcome","resolved_at"],
  file_operation_outbox: ["id","operation_type","owner_id","project_id","file_id","stored_name","size","release_quota","reservation_id","status","attempts","available_at","lease_until","lease_token","last_error","created_at","completed_at"],
  file_quota_releases: ["operation_id","owner_id","project_id","released_bytes","created_at"],
  balabase_recovery_watermark: ["singleton_id","committed_sequence","last_transaction_id","committed_at"],
  balabase_recovery_write_history_state: ["singleton_id","complete_from_sequence","history_version"],
  balabase_recovery_write_events: ["committed_sequence","transaction_id","committed_at"]
});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const validSchema = value => typeof value==="string" && /^[a-z][a-z0-9_]{0,62}$/.test(value);
const identifier = value => `"${value}"`;
function normalizeRow(row) {
  return Object.fromEntries(Object.entries(row).map(([key,value])=>[
    key,value instanceof Date ? value.toISOString() : value
  ]));
}
function validateSnapshot(snapshot, expectedSha256) {
  if(!snapshot||typeof snapshot!=="object"||snapshot.version!==1||
    typeof snapshot.snapshotId!=="string"||!Array.isArray(snapshot.tables))
    throw new Error("PostgreSQL file storage snapshot is invalid.");
  const bytes=Buffer.from(JSON.stringify(snapshot));
  const actual=digest(bytes);
  if(typeof expectedSha256!=="string"||actual!==expectedSha256)
    throw new Error("PostgreSQL file storage snapshot SHA-256 mismatch.");
  for(const [name,columns] of Object.entries(TABLES)){
    const table=snapshot.tables.find(item=>item?.name===name);
    if(!table||!Array.isArray(table.rows)||!Array.isArray(table.columns)||
      table.columns.length!==columns.length||
      table.columns.some((column,index)=>column!==columns[index])||
      table.rows.some(row=>!row||typeof row!=="object"||
        Object.keys(row).some(key=>!columns.includes(key))))
      throw new Error("PostgreSQL file storage snapshot table is invalid: "+name);
  }
  if(snapshot.tables.length!==Object.keys(TABLES).length)
    throw new Error("PostgreSQL file storage snapshot contains unexpected tables.");
  return bytes;
}

export class PostgresFileStorageBackupService {
  constructor({pool,schemaName="balabase",objectStorage=null}={}) {
    if(!pool||typeof pool.query!=="function"||typeof pool.connect!=="function")
      throw new TypeError("A PostgreSQL pool is required.");
    if(!validSchema(schemaName)) throw new TypeError("Invalid PostgreSQL schema name.");
    if(objectStorage!==null&&(!objectStorage||typeof objectStorage.putObject!=="function"||
      typeof objectStorage.getObject!=="function"))
      throw new TypeError("A compatible object storage adapter is required.");
    this.pool=pool;this.schemaName=schemaName;this.objectStorage=objectStorage;
  }
  get schema(){return identifier(this.schemaName);}
  async ensureSchema(){
    const metadata=new PostgresFileMetadataStore({pool:this.pool,schemaName:this.schemaName});
    const quota=new PostgresFileStorageQuota({pool:this.pool,schemaName:this.schemaName});
    await metadata.ensureSchema();await quota.ensureSchema();
    await ensurePostgresCommitLedger({ pool: this.pool, schemaName: this.schemaName });
  }
  async createSnapshot({snapshotId=randomUUID()}={}) {
    if(typeof snapshotId!=="string"||!/^[a-f0-9-]{16,64}$/i.test(snapshotId))
      throw new TypeError("A valid snapshot ID is required.");
    await this.ensureSchema();

    // One read-only REPEATABLE READ transaction gives all seven tables one
    // PostgreSQL MVCC snapshot, even while concurrent application writes continue.
    const client=await this.pool.connect();
    let began=false,releaseError;
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      began=true;
      const tables=[];
      for(const [name,columns] of Object.entries(TABLES)){
        const result=await client.query(`SELECT ${columns.map(identifier).join(",")}
          FROM ${this.schema}.${identifier(name)} ORDER BY ${identifier(columns[0])},${identifier(columns[1]||columns[0])}`);
        tables.push({name,columns:[...columns],rows:result.rows.map(normalizeRow)});
      }
      const watermarkRow = tables.find(table =>
        table.name === "balabase_recovery_watermark"
      )?.rows?.[0];
      const historyState = tables.find(table =>
        table.name === "balabase_recovery_write_history_state"
      )?.rows?.[0];
      if (!watermarkRow || !historyState) {
        throw new Error("PostgreSQL backup snapshot is missing committed-write history state.");
      }
      const recoveryWatermark = Object.freeze({
        sequence: Number(watermarkRow.committed_sequence),
        committedAt: watermarkRow.committed_at ?? null,
        historyVersion: Number(historyState.history_version),
        historyCompleteFromSequence: Number(historyState.complete_from_sequence)
      });
      const snapshot={
        version:1,snapshotId,sourceSchema:this.schemaName,
        consistency:"repeatable_read_read_only",
        createdAt:new Date().toISOString(),
        tables
      };
      const bytes=Buffer.from(JSON.stringify(snapshot));
      await client.query("COMMIT");
      began=false;
      return Object.freeze({
        success:true,snapshotId,sourceSchema:this.schemaName,
        consistency:snapshot.consistency,
        createdAt:snapshot.createdAt,sha256:digest(bytes),
        sizeBytes:bytes.length,bytes,snapshot,recoveryWatermark
      });
    } catch(error) {
      if(began) {
        try { await client.query("ROLLBACK"); }
        catch(rollbackError) {
          releaseError=rollbackError;
          throw new AggregateError([error,rollbackError],
            "PostgreSQL file storage snapshot and rollback both failed.");
        }
      } else {
        releaseError=error;
      }
      throw error;
    } finally {
      client.release(releaseError);
    }
  }

  async readFirstCommittedWriteAfter(sequence) {
    return readPostgresFirstCommittedWriteAfter({
      pool: this.pool,
      schemaName: this.schemaName,
      sequence
    });
  }

  async uploadSnapshot({snapshot,key}={}) {
    if(!this.objectStorage) throw new Error("Object storage is not configured.");
    if(!snapshot?.success||!Buffer.isBuffer(snapshot.bytes)||digest(snapshot.bytes)!==snapshot.sha256)
      throw new Error("A verified PostgreSQL file storage snapshot is required.");
    const objectKey=key||`postgres-file-storage/${snapshot.snapshotId}.json`;
    const uploaded=await this.objectStorage.putObject({
      key:objectKey,body:snapshot.bytes,contentType:"application/json"
    });
    const downloaded=await this.objectStorage.getObject({key:objectKey});
    const bytes=Buffer.from(downloaded.body);
    const sha256=digest(bytes);
    if(sha256!==snapshot.sha256||downloaded.sha256!==sha256||
      bytes.length!==snapshot.sizeBytes)
      throw new Error("PostgreSQL file storage snapshot failed remote read-after-write verification.");
    return {success:true,key:objectKey,sha256,sizeBytes:bytes.length,
      etag:uploaded?.etag??null,verified:true};
  }
  async restoreSnapshot({snapshot,expectedSha256,targetSchemaName}={}) {
    if(!validSchema(targetSchemaName)||targetSchemaName===this.schemaName)
      throw new TypeError("Restore requires a new isolated PostgreSQL target schema.");
    validateSnapshot(snapshot,expectedSha256);
    if(snapshot.sourceSchema!==this.schemaName)
      throw new Error("PostgreSQL file storage snapshot source schema does not match the configured provider.");
    const target=identifier(targetSchemaName);
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${target}`);
    const metadata=new PostgresFileMetadataStore({pool:this.pool,schemaName:targetSchemaName});
    const quota=new PostgresFileStorageQuota({pool:this.pool,schemaName:targetSchemaName});
    await metadata.ensureSchema();await quota.ensureSchema();
    await ensurePostgresCommitLedger({
      pool: this.pool,
      schemaName: targetSchemaName
    });
    const client=await this.pool.connect();
    let began=false,releaseError;
    try{
      await client.query("BEGIN");began=true;
      for(const name of Object.keys(TABLES)){
        const count=Number((await client.query(
          `SELECT COUNT(*)::bigint AS count FROM ${target}.${identifier(name)}`
        )).rows[0].count);
        const initializedSingleton = [
          "balabase_recovery_watermark",
          "balabase_recovery_write_history_state"
        ].includes(name);
        if (count !== (initializedSingleton ? 1 : 0)) {
          throw new Error("Restore target schema is not empty or initialized safely: " + name);
        }
      }
      // The initializer creates the singleton watermark and history baseline.
      // Replace those rows with the exact snapshot state before restoring events.
      for (const name of [
        "balabase_recovery_write_events",
        "balabase_recovery_write_history_state",
        "balabase_recovery_watermark"
      ]) {
        await client.query(`DELETE FROM ${target}.${identifier(name)}`);
      }
      for(const {name,rows} of snapshot.tables){
        const columns=TABLES[name];
        for(const row of rows){
          const values=columns.map(column=>row[column]??null);
          const placeholders=values.map((_,index)=>"$"+(index+1)).join(",");
          await client.query(`INSERT INTO ${target}.${identifier(name)}
            (${columns.map(identifier).join(",")}) VALUES(${placeholders})`,values);
        }
      }
      for(const [name,columns] of Object.entries(TABLES)){
        const expected=snapshot.tables.find(table=>table.name===name).rows.length;
        const actual=Number((await client.query(`SELECT COUNT(*)::bigint AS count FROM ${target}.${identifier(name)}`)).rows[0].count);
        if(actual!==expected) throw new Error("Restored PostgreSQL table row count mismatch: "+name);
      }
      await client.query("COMMIT");began=false;
      return {success:true,sourceSchema:this.schemaName,targetSchema:targetSchemaName,
        snapshotId:snapshot.snapshotId,sha256:expectedSha256,
        restoredTables:Object.fromEntries(snapshot.tables.map(table=>[table.name,table.rows.length]))};
    }catch(error){
      if(began){
        try{await client.query("ROLLBACK");}
        catch(rollbackError){releaseError=rollbackError;throw new AggregateError([error,rollbackError],"PostgreSQL restore and rollback both failed.");}
      }else releaseError=error;
      throw error;
    }finally{client.release(releaseError);}
  }
}
