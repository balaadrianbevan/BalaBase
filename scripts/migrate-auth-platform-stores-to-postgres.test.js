import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {migrateAuthPlatformStores} from "./migrate-auth-platform-stores-to-postgres.js";

const connectionString=process.env.BALABASE_TEST_POSTGRES_URL;
const enabled=process.env.CI==="true"&&process.env.BALABASE_RUN_POSTGRES_INTEGRATION==="true"&&typeof connectionString==="string"&&connectionString.length>0;

test("authentication and project migration is dry-run first, idempotent and row-verified",{skip:enabled?false:"Disposable CI PostgreSQL service is not enabled."},async t=>{
 const parsed=new URL(connectionString);
 if(decodeURIComponent(parsed.pathname)!=="/balabase_test"||!["postgres","localhost","127.0.0.1"].includes(parsed.hostname))throw new Error("Only the disposable local balabase_test database is permitted.");
 const dir=mkdtempSync(join(tmpdir(),"balabase-auth-migration-"));
 const schemaName="bb_migrate_"+randomUUID().replaceAll("-","");
 const paths={users:join(dir,"users.sqlite"),sessions:join(dir,"sessions.sqlite"),projects:join(dir,"projects.sqlite"),audit:join(dir,"audit.sqlite")};
 const now=Date.now(),iso=new Date(now).toISOString(),hash="balabase-scrypt-v1$"+"a".repeat(32)+"$"+"b".repeat(128);
 const u=new DatabaseSync(paths.users);
 u.exec("CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL,normalized_email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,status TEXT NOT NULL,email_verified_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)");
 u.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?)").run("u1","owner@example.test","owner@example.test",hash,"active",null,now,now);u.close();
 const s=new DatabaseSync(paths.sessions);
 s.exec("CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL)");
 s.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run("c".repeat(64),"u1",iso,new Date(now+60000).toISOString());s.close();
 const p=new DatabaseSync(paths.projects);
 p.exec("CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_user_id TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);CREATE TABLE project_members(project_id TEXT NOT NULL,user_id TEXT NOT NULL,role TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(project_id,user_id))");
 p.prepare("INSERT INTO projects VALUES(?,?,?,?,?)").run("p1","Fixture","u1",now,now);
 p.prepare("INSERT INTO project_members VALUES(?,?,?,?)").run("p1","u1","owner",now);p.close();
 const a=new DatabaseSync(paths.audit);
 a.exec("CREATE TABLE database_shard_migration_recovery_audit(id TEXT PRIMARY KEY,actor_user_id TEXT NOT NULL,project_id TEXT NOT NULL,resource_id TEXT NOT NULL,event_type TEXT NOT NULL,permission TEXT NOT NULL,decision TEXT NOT NULL,outcome TEXT NOT NULL,error_code TEXT,metadata_json TEXT,created_at TEXT NOT NULL)");
 a.prepare("INSERT INTO database_shard_migration_recovery_audit VALUES(?,?,?,?,?,?,?,?,?,?,?)").run("a1","u1","p1","r1","DATABASE_SHARD_MIGRATION_PLAN","migration:plan","AUTHORIZED","REQUESTED",null,'{"fixture":true}',iso);a.close();
 const pool=new Pool({connectionString,max:3,connectionTimeoutMillis:5000});
 t.after(async()=>{try{await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);}finally{await pool.end();rmSync(dir,{recursive:true,force:true});}});
 const dry=await migrateAuthPlatformStores({apply:false,connectionString,schemaName,sourcePaths:paths,pool});
 assert.equal(dry.applied,false);assert.equal(dry.sourceRows.users,1);
 assert.equal((await pool.query(`SELECT COUNT(*) AS n FROM "${schemaName}"."users"`)).rows[0].n,"0");
 const previous=process.env.BALABASE_MIGRATION_WRITES_PAUSED;
 process.env.BALABASE_MIGRATION_WRITES_PAUSED="true";
 try{
  const result=await migrateAuthPlatformStores({apply:true,connectionString,schemaName,sourcePaths:paths,pool});
  assert.equal(result.verified,true);
  await migrateAuthPlatformStores({apply:true,connectionString,schemaName,sourcePaths:paths,pool});
  for(const [table,count] of [["users",1],["sessions",1],["projects",1],["project_members",1],["database_shard_migration_recovery_audit",1]]){
   const row=(await pool.query(`SELECT COUNT(*) AS n FROM "${schemaName}"."${table}"`)).rows[0];
   assert.equal(Number(row.n),count);
  }
 }finally{if(previous===undefined)delete process.env.BALABASE_MIGRATION_WRITES_PAUSED;else process.env.BALABASE_MIGRATION_WRITES_PAUSED=previous;}
});
