import test from "node:test";
import assert from "node:assert/strict";
import {PostgresProjectStore} from "./postgres-platform-stores.js";
function pool(){const calls=[];let sequence=0;const query=async(sql,values=[])=>{calls.push({sql,values});if(sql.includes("UPDATE")&&sql.includes("balabase_recovery_watermark"))return {rows:[{committed_sequence:++sequence,committed_at:new Date().toISOString()}],rowCount:1};if(sql.includes('FROM "balabase"."projects"'))return {rows:[{id:"p1",name:"Project",owner_user_id:"owner"}],rowCount:1};if(sql.includes('INSERT INTO "balabase"."projects"'))return {rows:[],rowCount:1};return {rows:[],rowCount:1};};return {calls,query,connect:async()=>({query,release(){}})};}
test("PostgresProjectStore creates projects and owner membership in one transaction",async()=>{
 const p=pool(),s=new PostgresProjectStore({pool:p});
 const project=await s.createProject({name:"Project",ownerUserId:"owner"});
 assert.equal(project.owner_user_id,"owner");
 const sql=p.calls.map(x=>x.sql).join("\n");
 assert.match(sql,/BEGIN/);assert.match(sql,/COMMIT/);assert.match(sql,/"project_members"/);
 const projectDdl=p.calls.find(x=>x.sql.includes('CREATE TABLE IF NOT EXISTS')&&x.sql.includes('"projects"'));
 const memberDdl=p.calls.find(x=>x.sql.includes('CREATE TABLE IF NOT EXISTS')&&x.sql.includes('"project_members"'));
 assert.match(projectDdl.sql,/FOREIGN KEY\(owner_user_id\)/);
 assert.match(projectDdl.sql,/ON DELETE CASCADE/);
 assert.match(memberDdl.sql,/FOREIGN KEY\(user_id\)/);
 assert.match(memberDdl.sql,/ON DELETE CASCADE/);
 const schemaReady=p.calls.findIndex(x=>x.sql.includes('CREATE TABLE IF NOT EXISTS')&&x.sql.includes('"projects"'));
 const transactionStart=p.calls.findIndex(x=>x.sql==="BEGIN");
 assert.ok(schemaReady>=0&&transactionStart>schemaReady,"schema must initialize before transaction starts");
});
test("PostgresProjectStore validates role input",async()=>{
 const s=new PostgresProjectStore({pool:pool()});
 await assert.rejects(()=>s.addMember("p1","owner","u1","admin"),e=>e.code==="INVALID_PROJECT_ROLE");
});

test("PostgresProjectStore exposes a successful asynchronous connection check",async()=>{
 const s=new PostgresProjectStore({pool:pool()});
 assert.equal(await s.checkConnection(),true);
});
