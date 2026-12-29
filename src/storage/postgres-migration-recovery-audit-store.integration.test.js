import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {PostgresDatabaseShardMigrationRecoveryAuditStore} from "./postgres-migration-recovery-audit-store.js";
import {ensurePostgresCommitLedger} from "./postgres-commit-ledger.js";
const connectionString=process.env.BALABASE_TEST_POSTGRES_URL;
const enabled=process.env.CI==="true"&&process.env.BALABASE_RUN_POSTGRES_INTEGRATION==="true"&&typeof connectionString==="string"&&connectionString.length>0;
test("PostgreSQL migration audit persists actor-scoped immutable records",{skip:enabled?false:"Disposable CI PostgreSQL service is not enabled."},async t=>{
 const parsed=new URL(connectionString);
 if(decodeURIComponent(parsed.pathname)!=="/balabase_test"||!["postgres","localhost","127.0.0.1"].includes(parsed.hostname))throw new Error("Only the local disposable balabase_test database is permitted.");
 const pool=new Pool({connectionString,max:2,connectionTimeoutMillis:5000});
 const schemaName="bb_audit_"+randomUUID().replaceAll("-","");
 const store=new PostgresDatabaseShardMigrationRecoveryAuditStore({pool,schemaName});
 t.after(async()=>{store.close();try{await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);}finally{await pool.end();}});
 await ensurePostgresCommitLedger({pool,schemaName});
 const readWatermark=async()=>Number((await pool.query(
  `SELECT committed_sequence FROM "${schemaName}"."balabase_recovery_watermark" WHERE singleton_id=1`
 )).rows[0].committed_sequence);
 assert.equal(await readWatermark(),0);
 const row=await store.write({actorUserId:"actor-1",projectId:"project-1",resourceId:"migration-1",eventType:"DATABASE_SHARD_MIGRATION_PLAN",permission:"migration:plan",decision:"AUTHORIZED",outcome:"REQUESTED",metadata:{traceId:"trace-1"}});
 assert.equal(row.actorUserId,"actor-1");assert.deepEqual(row.metadata,{traceId:"trace-1"});
 assert.equal(await readWatermark(),1,"audit append must advance the platform commit ledger");
 assert.equal(await store.getById(row.id,"other-actor","project-1"),null);
 assert.equal((await store.listByProject("actor-1","project-1")).length,1);
 assert.equal(await store.countByProject("actor-1","project-1"),1);
 await assert.rejects(()=>pool.query(`UPDATE "${schemaName}"."database_shard_migration_recovery_audit" SET outcome='SUCCEEDED' WHERE id=$1`,[row.id]),/immutable/);
 await assert.rejects(()=>pool.query(`DELETE FROM "${schemaName}"."database_shard_migration_recovery_audit" WHERE id=$1`,[row.id]),/immutable/);
 assert.equal(await store.checkConnection(),true);
});
