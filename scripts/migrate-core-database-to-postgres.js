/*
 * BALABASE CORE SQLITE -> POSTGRESQL MIGRATION
 * Read-only source, dry-run by default, transactionally copied and verified.
 * Source database is never modified or deleted.
 * FOR THE GLORY OF YAHUAH
 */
import {DatabaseSync} from "node:sqlite";
import {Pool} from "pg";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {PostgresStorageAdapter} from "../src/storage/postgres-adapter.js";

function schemaSql(value){
 if(typeof value!=="string"||!/^[a-z][a-z0-9_]{0,62}$/.test(value))throw new Error("Invalid PostgreSQL schema name.");
 return '"'+value+'"';
}
function readRows(db,name){
 if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name))throw new Error("Required SQLite table is missing: "+name);
 return db.prepare('SELECT * FROM "'+name+'"').all();
}
function sameNumber(a,b){return Number(a)===Number(b);}
function sameTime(a,b){if(a==null||b==null)return a==null&&b==null;return new Date(a).getTime()===new Date(b).getTime();}
function sameJson(a,b){return JSON.stringify(typeof a==="string"?JSON.parse(a):a)===JSON.stringify(typeof b==="string"?JSON.parse(b):b);}
function verify(ok,table,id){if(!ok)throw new Error("Core migration conflict or verification failure: "+table+"/"+id);}

export async function migrateCoreDatabase({
 apply=false,
 connectionString=process.env.BALABASE_POSTGRES_URL,
 schemaName=process.env.BALABASE_POSTGRES_SCHEMA||"balabase",
 sourcePath=process.env.BALABASE_DATABASE_PATH||"./data/balabase-database.sqlite",
 pool:suppliedPool=null
}={}){
 if(typeof connectionString!=="string"||!connectionString.trim())throw new Error("BALABASE_POSTGRES_URL is required.");
 const schema=schemaSql(schemaName);
 if(typeof sourcePath!=="string"||!sourcePath.trim())throw new Error("A core SQLite source path is required.");
 if(apply&&process.env.BALABASE_MIGRATION_WRITES_PAUSED!=="true")throw new Error("Apply mode requires BALABASE_MIGRATION_WRITES_PAUSED=true.");
 if(apply&&process.env.NODE_ENV==="production"&&process.env.BALABASE_ALLOW_STORAGE_MIGRATION!=="true")throw new Error("Production migration requires BALABASE_ALLOW_STORAGE_MIGRATION=true.");
 const db=new DatabaseSync(resolve(sourcePath),{readOnly:true});
 const ownsPool=!suppliedPool;
 const pool=suppliedPool||new Pool({connectionString,max:3,connectionTimeoutMillis:5000});
 let client=null,began=false,failure=null;
 try{
  if(db.prepare("PRAGMA quick_check").get()?.quick_check!=="ok")throw new Error("Core SQLite integrity check failed.");
  const collections=readRows(db,"database_collections");
  const records=readRows(db,"database_records");
  const watermarks=readRows(db,"balabase_recovery_watermark");
  if(watermarks.length!==1||Number(watermarks[0].singleton_id)!==1)throw new Error("Core committed-write watermark row is missing or invalid.");
  const adapter=new PostgresStorageAdapter({pool,schemaName});
  const health=await adapter.checkConnection();
  if(health.connected!==true||health.transactionReady!==true)throw new Error("PostgreSQL core database is not ready.");
  await pool.query(`CREATE TABLE IF NOT EXISTS ${schema}."balabase_recovery_watermark"(
   singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
   committed_sequence BIGINT NOT NULL CHECK(committed_sequence>=0),
   last_transaction_id TEXT,committed_at TIMESTAMPTZ)`);
  const summary={mode:apply?"apply":"dry-run",sourcePath:resolve(sourcePath),targetSchema:schemaName,sourceRows:{database_collections:collections.length,database_records:records.length,watermark:1},sourcePreserved:true,applied:false,verified:false};
  if(!apply){console.log(JSON.stringify(summary,null,2));return summary;}
  client=await pool.connect();await client.query("BEGIN");began=true;
  const table=name=>schema+'."'+name+'"';
  for(const r of collections){
   await client.query(`INSERT INTO ${table("database_collections")}(id,user_id,project_id,name,description,fields_json,schema_version,database_version,created_at,updated_at)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10) ON CONFLICT(id) DO NOTHING`,
    [r.id,r.user_id,r.project_id,r.name,r.description,r.fields_json,r.schema_version,r.database_version,r.created_at,r.updated_at]);
   const t=(await client.query(`SELECT * FROM ${table("database_collections")} WHERE id=$1`,[r.id])).rows[0];
   verify(t&&t.user_id===r.user_id&&t.project_id===r.project_id&&t.name===r.name&&t.description===r.description&&sameJson(t.fields_json,r.fields_json)&&sameNumber(t.schema_version,r.schema_version)&&t.database_version===r.database_version&&sameTime(t.created_at,r.created_at)&&sameTime(t.updated_at,r.updated_at),"database_collections",r.id);
  }
  for(const r of records){
   await client.query(`INSERT INTO ${table("database_records")}(id,collection_id,user_id,project_id,data_json,created_at,updated_at)
    VALUES($1,$2,$3,$4,$5::jsonb,$6,$7) ON CONFLICT(id) DO NOTHING`,
    [r.id,r.collection_id,r.user_id,r.project_id,r.data_json,r.created_at,r.updated_at]);
   const t=(await client.query(`SELECT * FROM ${table("database_records")} WHERE id=$1`,[r.id])).rows[0];
   verify(t&&t.collection_id===r.collection_id&&t.user_id===r.user_id&&t.project_id===r.project_id&&sameJson(t.data_json,r.data_json)&&sameTime(t.created_at,r.created_at)&&sameTime(t.updated_at,r.updated_at),"database_records",r.id);
  }
  const w=watermarks[0];
  await client.query(`INSERT INTO ${table("balabase_recovery_watermark")}(singleton_id,committed_sequence,last_transaction_id,committed_at)
   VALUES(1,$1,$2,$3)
   ON CONFLICT(singleton_id) DO UPDATE SET
    committed_sequence=EXCLUDED.committed_sequence,
    last_transaction_id=EXCLUDED.last_transaction_id,
    committed_at=EXCLUDED.committed_at
   WHERE ${table("balabase_recovery_watermark")}.committed_sequence=0
    AND ${table("balabase_recovery_watermark")}.last_transaction_id IS NULL
    AND ${table("balabase_recovery_watermark")}.committed_at IS NULL`,
   [w.committed_sequence,w.last_transaction_id,w.committed_at]);
  const target=(await client.query(`SELECT * FROM ${table("balabase_recovery_watermark")} WHERE singleton_id=1`)).rows[0];
  verify(target&&sameNumber(target.committed_sequence,w.committed_sequence)&&target.last_transaction_id===(w.last_transaction_id??null)&&sameTime(target.committed_at,w.committed_at),"watermark","1");
  await client.query("COMMIT");began=false;
  summary.applied=true;summary.verified=true;
  console.log(JSON.stringify(summary,null,2));return summary;
 }catch(error){
  failure=error;
  if(began){try{await client.query("ROLLBACK");}catch(rollbackError){failure=new AggregateError([error,rollbackError],"Core migration and rollback both failed.");}}
 }finally{
  client?.release();db.close();if(ownsPool)await pool.end();
 }
 if(failure)throw failure;
}

if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url))){
 const apply=process.argv.includes("--apply");
 await migrateCoreDatabase({apply});
 if(!apply)console.log("Dry run only; source core database remains unchanged.");
}
