import test from "node:test";
import assert from "node:assert/strict";
import {PostgresDatabaseShardMigrationRecoveryAuditStore} from "./postgres-migration-recovery-audit-store.js";
function fakePool(){
 const calls=[];
 let sequence=0;
 const query=async(sql,values=[])=>{
  calls.push({sql,values});
  if(sql.includes("UPDATE")&&sql.includes("balabase_recovery_watermark")) {
   return {rows:[{committed_sequence:++sequence,committed_at:new Date().toISOString()}],rowCount:1};
  }
  if(sql.includes("INSERT INTO")&&sql.includes("database_shard_migration_recovery_audit"))return {rows:[],rowCount:1};
  if(sql.includes("SELECT COUNT(*)"))return {rows:[{total:"2"}],rowCount:1};
  if(sql.includes("SELECT *")&&sql.includes("database_shard_migration_recovery_audit"))return {rows:[],rowCount:0};
  return {rows:[],rowCount:1};
 };
 return {calls,query,connect:async()=>({query,release(){}})};
}
test("Postgres audit store validates schema and uses append-only SQL",async()=>{
 const p=fakePool(),s=new PostgresDatabaseShardMigrationRecoveryAuditStore({pool:p});
 const result=await s.write({actorUserId:"actor",projectId:"project",resourceId:"migration",eventType:"DATABASE_SHARD_MIGRATION_PLAN",permission:"migration:plan",decision:"AUTHORIZED",metadata:{traceId:"trace-1"}});
 assert.equal(result,null);
 const insert=p.calls.find(x=>x.sql.includes("INSERT INTO")&&x.sql.includes("database_shard_migration_recovery_audit"));
 assert.ok(insert);assert.equal(insert.values[1],"actor");assert.equal(JSON.parse(insert.values[9]).traceId,"trace-1");
 assert.ok(p.calls.some(x=>x.sql.includes("BEFORE UPDATE OR DELETE")));
 assert.ok(p.calls.some(x=>x.sql.includes("CREATE TABLE IF NOT EXISTS")&&x.sql.includes("balabase_recovery_watermark")));
 assert.equal(await s.countByProject("actor","project"),2);
 assert.equal(await s.checkConnection(),true);
});
test("Postgres audit store rejects invalid events, metadata and pagination",async()=>{
 const s=new PostgresDatabaseShardMigrationRecoveryAuditStore({pool:fakePool()});
 await assert.rejects(()=>s.write({actorUserId:"a",projectId:"p",resourceId:"r",eventType:"UNLISTED",permission:"x",decision:"AUTHORIZED"}),e=>e.code==="INVALID_AUDIT_INPUT");
 await assert.rejects(()=>s.write({actorUserId:"a",projectId:"p",resourceId:"r",eventType:"DATABASE_SHARD_MIGRATION_PLAN",permission:"x",decision:"AUTHORIZED",metadata:[]}),e=>e.code==="INVALID_AUDIT_METADATA");
 await assert.rejects(()=>s.listByProject("a","p",{limit:501}),e=>e.code==="INVALID_PAGINATION");
});
