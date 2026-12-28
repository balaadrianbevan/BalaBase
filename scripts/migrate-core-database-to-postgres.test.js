import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {migrateCoreDatabase} from "./migrate-core-database-to-postgres.js";
const connectionString=process.env.BALABASE_TEST_POSTGRES_URL;
const enabled=process.env.CI==="true"&&process.env.BALABASE_RUN_POSTGRES_INTEGRATION==="true"&&typeof connectionString==="string"&&connectionString.length>0;
test("core database migration is dry-run first, idempotent and row-verified",{skip:enabled?false:"Disposable CI PostgreSQL service is not enabled."},async t=>{
 const parsed=new URL(connectionString);
 if(decodeURIComponent(parsed.pathname)!=="/balabase_test"||!["postgres","localhost","127.0.0.1"].includes(parsed.hostname))throw new Error("Only the disposable local balabase_test database is permitted.");
 const dir=mkdtempSync(join(tmpdir(),"balabase-core-migration-"));
 const sourcePath=join(dir,"core.sqlite"),schemaName="bb_core_migrate_"+randomUUID().replaceAll("-","");
 const now=new Date().toISOString(),db=new DatabaseSync(sourcePath);
 db.exec(`CREATE TABLE database_collections(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,project_id TEXT NOT NULL,name TEXT NOT NULL COLLATE NOCASE,description TEXT NOT NULL DEFAULT '',fields_json TEXT NOT NULL,schema_version INTEGER NOT NULL DEFAULT 1,database_version TEXT NOT NULL DEFAULT '1.0.0',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(user_id,project_id,name));
 CREATE TABLE database_records(id TEXT PRIMARY KEY,collection_id TEXT NOT NULL,user_id TEXT NOT NULL,project_id TEXT NOT NULL,data_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,FOREIGN KEY(collection_id) REFERENCES database_collections(id) ON DELETE CASCADE);
 CREATE TABLE balabase_recovery_watermark(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),committed_sequence INTEGER NOT NULL CHECK(committed_sequence>=0),last_transaction_id TEXT,committed_at TEXT);`);
 db.prepare("INSERT INTO balabase_recovery_watermark VALUES(1,7,'tx-7',?)").run(now);
 db.prepare("INSERT INTO database_collections VALUES(?,?,?,?,?,?,?,?,?,?)").run("c1","u1","p1","Customers","fixture",'{"fields":[{"name":"email"}]}',1,"1.0.0",now,now);
 db.prepare("INSERT INTO database_records VALUES(?,?,?,?,?,?,?)").run("r1","c1","u1","p1",'{"email":"a@example.test"}',now,now);db.close();
 const pool=new Pool({connectionString,max:3,connectionTimeoutMillis:5000});
 t.after(async()=>{try{await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);}finally{await pool.end();rmSync(dir,{recursive:true,force:true});}});
 const dry=await migrateCoreDatabase({apply:false,connectionString,schemaName,sourcePath,pool});
 assert.equal(dry.applied,false);assert.equal(dry.sourceRows.database_collections,1);
 assert.equal((await pool.query(`SELECT COUNT(*) AS n FROM "${schemaName}"."database_collections"`)).rows[0].n,"0");
 const previous=process.env.BALABASE_MIGRATION_WRITES_PAUSED;process.env.BALABASE_MIGRATION_WRITES_PAUSED="true";
 try{
  const applied=await migrateCoreDatabase({apply:true,connectionString,schemaName,sourcePath,pool});
  assert.equal(applied.verified,true);
  await migrateCoreDatabase({apply:true,connectionString,schemaName,sourcePath,pool});
  assert.equal(Number((await pool.query(`SELECT COUNT(*) AS n FROM "${schemaName}"."database_collections"`)).rows[0].n),1);
  assert.equal(Number((await pool.query(`SELECT COUNT(*) AS n FROM "${schemaName}"."database_records"`)).rows[0].n),1);
  const watermark=(await pool.query(`SELECT committed_sequence,last_transaction_id FROM "${schemaName}"."balabase_recovery_watermark"`)).rows[0];
  assert.equal(Number(watermark.committed_sequence),7);assert.equal(watermark.last_transaction_id,"tx-7");
 }finally{if(previous===undefined)delete process.env.BALABASE_MIGRATION_WRITES_PAUSED;else process.env.BALABASE_MIGRATION_WRITES_PAUSED=previous;}
});
