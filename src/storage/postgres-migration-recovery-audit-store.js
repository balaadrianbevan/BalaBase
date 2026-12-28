/*
 * BALABASE POSTGRESQL MIGRATION RECOVERY AUDIT STORE
 * Append-only, actor/project-scoped audit persistence.
 * FOR THE GLORY OF YAHUAH
 */
import {randomUUID} from "node:crypto";
import {runPostgresWriteTransaction} from "./postgres-commit-ledger.js";

const EVENT_TYPES=new Set([
 "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
 "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED",
 "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED",
 "DATABASE_SHARD_MIGRATION_RECOVERY_DENIED",
 "DATABASE_SHARD_MIGRATION_HISTORY_LIST",
 "DATABASE_SHARD_MIGRATION_PLAN",
 "DATABASE_SHARD_MIGRATION_HISTORY_READ",
 "DATABASE_SHARD_MIGRATION_EXECUTE",
 "DATABASE_SHARD_MIGRATION_CANCEL"
]);
const DECISIONS=new Set(["AUTHORIZED","DENIED"]);
const OUTCOMES=new Set(["REQUESTED","SUCCEEDED","FAILED","DENIED","UNKNOWN"]);
const MAX_METADATA_BYTES=16384;

function validatePool(pool){
 if(!pool||typeof pool.query!=="function"||typeof pool.connect!=="function")throw new TypeError("A PostgreSQL pool with query() and connect() is required.");
}
function schema(value="balabase"){
 if(typeof value!=="string"||!/^[a-z][a-z0-9_]{0,62}$/.test(value))throw new TypeError("Invalid PostgreSQL schema name.");
 return '"'+value+'"';
}
function validateString(value,label,max=128){
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)throw Object.assign(new TypeError("Invalid "+label+"."),{code:"INVALID_AUDIT_INPUT"});
 return value.trim();
}
function validateOptionalString(value,label,max=128){
 return value===undefined||value===null?null:validateString(value,label,max);
}
function validateEnum(value,allowed,label){
 if(typeof value!=="string"||!allowed.has(value))throw Object.assign(new TypeError("Invalid "+label+"."),{code:"INVALID_AUDIT_INPUT"});
 return value;
}
function serializeMetadata(value){
 if(value===undefined||value===null)return null;
 if(typeof value!=="object"||Array.isArray(value))throw Object.assign(new TypeError("Audit metadata must be an object."),{code:"INVALID_AUDIT_METADATA"});
 let json;try{json=JSON.stringify(value);}catch{throw Object.assign(new TypeError("Audit metadata could not be serialized."),{code:"INVALID_AUDIT_METADATA"});}
 if(typeof json!=="string")throw Object.assign(new TypeError("Audit metadata could not be serialized."),{code:"INVALID_AUDIT_METADATA"});
 if(Buffer.byteLength(json,"utf8")>MAX_METADATA_BYTES)throw Object.assign(new TypeError("Audit metadata exceeds the permitted size."),{code:"AUDIT_METADATA_TOO_LARGE"});
 return json;
}
function mapRow(row){
 if(!row)return null;
 let metadata=null;
 if(row.metadata_json!==null&&row.metadata_json!==undefined){
  if(typeof row.metadata_json==="string"){
   try{metadata=JSON.parse(row.metadata_json);}catch{throw Object.assign(new Error("Stored audit metadata is invalid."),{code:"CORRUPT_AUDIT_METADATA"});}
  }else metadata=row.metadata_json;
 }
 return Object.freeze({
  id:row.id,actorUserId:row.actor_user_id,projectId:row.project_id,
  resourceId:row.resource_id,eventType:row.event_type,permission:row.permission,
  decision:row.decision,outcome:row.outcome,errorCode:row.error_code,
  metadata,createdAt:new Date(row.created_at).toISOString()
 });
}

export class PostgresDatabaseShardMigrationRecoveryAuditStore{
 constructor({pool,schemaName="balabase"}={}){
  validatePool(pool);this.pool=pool;this.schemaName=schemaName;this.schemaSql=schema(schemaName);
  this.ready=null;this.closed=false;
 }
 ensureOpen(){if(this.closed)throw Object.assign(new Error("Recovery audit store is closed."),{code:"AUDIT_STORE_CLOSED"});}
 async ensureReady(){
  this.ensureOpen();
  if(!this.ready)this.ready=this.initialize().catch(error=>{this.ready=null;throw error;});
  return this.ready;
 }
 async initialize(){
  await this.pool.query(`CREATE SCHEMA IF NOT EXISTS ${this.schemaSql}`);
  await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schemaSql}."database_shard_migration_recovery_audit"(
   id TEXT PRIMARY KEY,actor_user_id TEXT NOT NULL,project_id TEXT NOT NULL,
   resource_id TEXT NOT NULL,event_type TEXT NOT NULL,permission TEXT NOT NULL,
   decision TEXT NOT NULL,outcome TEXT NOT NULL,error_code TEXT,
   metadata_json JSONB,created_at TIMESTAMPTZ NOT NULL
  )`);
  await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_migration_recovery_audit_actor_project
   ON ${this.schemaSql}."database_shard_migration_recovery_audit"(actor_user_id,project_id,created_at DESC)`);
  await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_migration_recovery_audit_resource
   ON ${this.schemaSql}."database_shard_migration_recovery_audit"(resource_id,created_at DESC)`);
  await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_migration_recovery_audit_event
   ON ${this.schemaSql}."database_shard_migration_recovery_audit"(event_type,created_at DESC)`);
  await this.pool.query(`CREATE OR REPLACE FUNCTION ${this.schemaSql}.prevent_migration_recovery_audit_mutation()
   RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'Migration audit records are immutable';
   END; $$`);
  await this.pool.query(`DROP TRIGGER IF EXISTS migration_recovery_audit_no_mutation
   ON ${this.schemaSql}."database_shard_migration_recovery_audit"`);
  await this.pool.query(`CREATE TRIGGER migration_recovery_audit_no_mutation
   BEFORE UPDATE OR DELETE ON ${this.schemaSql}."database_shard_migration_recovery_audit"
   FOR EACH ROW EXECUTE FUNCTION ${this.schemaSql}.prevent_migration_recovery_audit_mutation()`);
 }
 async query(sql,values=[]){await this.ensureReady();return this.pool.query(sql,values);}
 async write(event={}){
  this.ensureOpen();
  const id=randomUUID();
  const actorUserId=validateString(event.actorUserId,"actor user ID");
  const projectId=validateString(event.projectId,"project ID");
  const resourceId=validateString(event.resourceId,"resource ID");
  const eventType=validateEnum(event.eventType,EVENT_TYPES,"event type");
  const permission=validateString(event.permission,"permission");
  const decision=validateEnum(event.decision,DECISIONS,"authorization decision");
  const outcome=validateEnum(event.outcome??"REQUESTED",OUTCOMES,"migration outcome");
  const errorCode=validateOptionalString(event.errorCode,"error code");
  const metadataJson=serializeMetadata(event.metadata);
  const createdAt=new Date().toISOString();
  try{
   await this.ensureReady();
   await runPostgresWriteTransaction({
    pool:this.pool,
    schemaName:this.schemaName,
    callback:client=>client.query(`INSERT INTO ${this.schemaSql}."database_shard_migration_recovery_audit"
     (id,actor_user_id,project_id,resource_id,event_type,permission,decision,outcome,error_code,metadata_json,created_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
     [id,actorUserId,projectId,resourceId,eventType,permission,decision,outcome,errorCode,metadataJson,createdAt])
   });
  }catch(error){throw Object.assign(new Error("Could not append audit record: "+error.message),{code:"AUDIT_WRITE_FAILED",cause:error});}
  return this.getById(id,actorUserId,projectId);
 }
 async getById(id,actorUserId,projectId){
  id=validateString(id,"audit ID");actorUserId=validateString(actorUserId,"actor user ID");projectId=validateString(projectId,"project ID");
  const r=await this.query(`SELECT * FROM ${this.schemaSql}."database_shard_migration_recovery_audit"
   WHERE id=$1 AND actor_user_id=$2 AND project_id=$3`,[id,actorUserId,projectId]);
  return mapRow(r.rows[0]);
 }
 async listByProject(actorUserId,projectId,{limit=100,offset=0}={}){
  actorUserId=validateString(actorUserId,"actor user ID");projectId=validateString(projectId,"project ID");
  if(!Number.isSafeInteger(limit)||limit<1||limit>500||!Number.isSafeInteger(offset)||offset<0)
   throw Object.assign(new TypeError("Invalid pagination."),{code:"INVALID_PAGINATION"});
  const r=await this.query(`SELECT * FROM ${this.schemaSql}."database_shard_migration_recovery_audit"
   WHERE actor_user_id=$1 AND project_id=$2 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
   [actorUserId,projectId,limit,offset]);
  return r.rows.map(mapRow);
 }
 async countByProject(actorUserId,projectId){
  actorUserId=validateString(actorUserId,"actor user ID");projectId=validateString(projectId,"project ID");
  const r=await this.query(`SELECT COUNT(*) AS total FROM ${this.schemaSql}."database_shard_migration_recovery_audit"
   WHERE actor_user_id=$1 AND project_id=$2`,[actorUserId,projectId]);
  return Number(r.rows[0]?.total||0);
 }
 async checkConnection(){try{await this.query("SELECT 1 AS connected");return true;}catch{return false;}}
 close(){this.closed=true;return true;}
}
