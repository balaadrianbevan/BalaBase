/*
 * BALABASE POSTGRESQL FILE STORAGE BACKUP AND RESTORE
 * Snapshots and restores the PostgreSQL file metadata/quota tables.
 * Restore is isolated to a new schema and never overwrites a source schema.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { PostgresFileMetadataStore, PostgresFileStorageQuota } from "./postgres-file-storage.js";

const TABLES = Object.freeze({
  stored_files: ["id","owner_id","project_id","original_name","stored_name","content_type","size","created_at"],
  project_file_quotas: ["owner_id","project_id","max_bytes","max_files","updated_at"],
  project_file_usage: ["owner_id","project_id","used_bytes","used_files","reserved_bytes","reserved_files","updated_at"],
  owner_file_quotas: ["owner_id","max_bytes","max_files","updated_at"],
  file_upload_reservations: ["id","owner_id","project_id","size","created_at","expires_at"]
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
    typeof snapshot.snapshotId!=="string"||!/^[a-f0-9-]{16,64}$/i.test(snapshot.snapshotId)||
    !validSchema(snapshot.sourceSchema)||typeof snapshot.createdAt!=="string"||
    !Number.isFinite(Date.parse(snapshot.createdAt))||!Array.isArray(snapshot.tables))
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
      table.rows.some(row=>!row||typeof row!=="object"||Array.isArray(row)||
        Object.keys(row).length!==columns.length||
        columns.some(column=>!Object.prototype.hasOwnProperty.call(row,column))||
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
  }
  async createSnapshot({snapshotId=randomUUID()}={}) {
    if(typeof snapshotId!=="string"||!/^[a-f0-9-]{16,64}$/i.test(snapshotId))
      throw new TypeError("A valid snapshot ID is required.");
    await this.ensureSchema();
    const client=await this.pool.connect();
    let began=false,releaseError;
    try {
      // A single repeatable-read snapshot prevents metadata and quota tables
      // from representing different points in time during concurrent writes.
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      began=true;
      const tables=[];
      for(const [name,columns] of Object.entries(TABLES)){
        const result=await client.query(`SELECT ${columns.map(identifier).join(",")}
          FROM ${this.schema}.${identifier(name)} ORDER BY ${identifier(columns[0])},${identifier(columns[1]||columns[0])}`);
        tables.push({name,columns:[...columns],rows:result.rows.map(normalizeRow)});
      }
      const snapshot={
        version:1,snapshotId,sourceSchema:this.schemaName,
        createdAt:new Date().toISOString(),
        tables
      };
      const bytes=Buffer.from(JSON.stringify(snapshot));
      await client.query("COMMIT");
      began=false;
      return Object.freeze({
        success:true,snapshotId,sourceSchema:this.schemaName,
        createdAt:snapshot.createdAt,sha256:digest(bytes),
        sizeBytes:bytes.length,bytes,snapshot
      });
    } catch(error) {
      if(began) {
        try { await client.query("ROLLBACK"); }
        catch(rollbackError) {
          releaseError=rollbackError;
          throw new AggregateError([error,rollbackError],
            "PostgreSQL file snapshot and rollback both failed.");
        }
      } else {
        releaseError=error;
      }
      throw error;
    } finally {
      client.release(releaseError);
    }
  }
  async uploadSnapshot({snapshot,key}={}) {
    if(!this.objectStorage) throw new Error("Object storage is not configured.");
    if(!snapshot?.success||!Buffer.isBuffer(snapshot.bytes)||digest(snapshot.bytes)!==snapshot.sha256)
      throw new Error("A verified PostgreSQL file storage snapshot is required.");
    const objectKey=key||`postgres-file-storage/${snapshot.snapshotId}.json`;
    let uploaded = null;
    let uploadError = null;
    try {
      // Snapshot identities are immutable: retries may verify an existing
      // identical object, but must never replace different recovery evidence.
      uploaded=await this.objectStorage.putObject({
        key:objectKey,body:snapshot.bytes,contentType:"application/json",
        ifAbsent:true
      });
    } catch (error) {
      uploadError = error;
    }
    const downloaded=await this.objectStorage.getObject({key:objectKey});
    const bytes=downloaded?.body ? Buffer.from(downloaded.body) : null;
    const sha256=bytes ? digest(bytes) : null;
    if(!bytes || sha256!==snapshot.sha256||downloaded.sha256!==sha256||
      bytes.length!==snapshot.sizeBytes) {
      if (uploadError) throw uploadError;
      throw new Error("PostgreSQL file storage snapshot failed remote read-after-write verification.");
    }
    return {success:true,key:objectKey,sha256,sizeBytes:bytes.length,
      etag:uploaded?.etag??downloaded?.etag??null,verified:true};
  }
  async restoreSnapshot({snapshot,expectedSha256,targetSchemaName}={}) {
    if(!validSchema(targetSchemaName)||targetSchemaName===this.schemaName)
      throw new TypeError("Restore requires a new isolated PostgreSQL target schema.");
    validateSnapshot(snapshot,expectedSha256);
    if(snapshot.sourceSchema!==this.schemaName)
      throw new Error("PostgreSQL file storage snapshot source schema does not match the configured provider.");

    const target=identifier(targetSchemaName);
    const metadata=new PostgresFileMetadataStore({pool:this.pool,schemaName:targetSchemaName});
    const quota=new PostgresFileStorageQuota({pool:this.pool,schemaName:targetSchemaName});
    let schemaCreated=false;
    let client=null;
    let began=false;
    let releaseError;

    try {
      // CREATE SCHEMA without IF NOT EXISTS is deliberate: a restore must
      // never adopt, truncate, or later clean up a schema it did not create.
      await this.pool.query(`CREATE SCHEMA ${target}`);
      schemaCreated=true;
      await metadata.ensureSchema();
      await quota.ensureSchema();

      client=await this.pool.connect();
      await client.query("BEGIN");
      began=true;

      for(const name of Object.keys(TABLES)){
        const count=(await client.query(
          `SELECT COUNT(*)::bigint AS count FROM ${target}.${identifier(name)}`
        )).rows[0].count;
        if(BigInt(count)!==0n) throw new Error("Restore target schema is not empty: "+name);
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

      for(const [name] of Object.entries(TABLES)){
        const expected=snapshot.tables.find(table=>table.name===name).rows.length;
        const actual=(await client.query(
          `SELECT COUNT(*)::bigint AS count FROM ${target}.${identifier(name)}`
        )).rows[0].count;
        if(BigInt(actual)!==BigInt(expected))
          throw new Error("Restored PostgreSQL table row count mismatch: "+name);
      }

      await client.query("COMMIT");
      began=false;
      client.release();
      client=null;

      return {
        success:true,sourceSchema:this.schemaName,targetSchema:targetSchemaName,
        snapshotId:snapshot.snapshotId,sha256:expectedSha256,
        restoredTables:Object.fromEntries(snapshot.tables.map(table=>[table.name,table.rows.length]))
      };
    } catch(error) {
      let failure=error;
      if(client){
        if(began){
          try { await client.query("ROLLBACK"); }
          catch(rollbackError){
            releaseError=rollbackError;
            failure=new AggregateError([failure,rollbackError],
              "PostgreSQL restore and rollback both failed.");
          }
        }
        try { client.release(releaseError); }
        catch(releaseFailure){
          failure=new AggregateError([failure,releaseFailure],
            "PostgreSQL restore failed and its connection could not be released cleanly.");
        }
        client=null;
      }

      if(schemaCreated){
        try {
          // The schema was created exclusively by this invocation. Remove
          // partial DDL/data after a failed restore; never touch pre-existing
          // schemas (CREATE SCHEMA above would have failed before this flag).
          await this.pool.query(`DROP SCHEMA ${target} CASCADE`);
        } catch(cleanupError) {
          failure=new AggregateError([failure,cleanupError],
            "PostgreSQL restore failed and its isolated target schema could not be cleaned up.");
        }
      }
      throw failure;
    }
  }
}
