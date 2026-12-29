import test from "node:test";
import assert from "node:assert/strict";
import {PostgresSessionStore} from "./postgres-platform-stores.js";
function pool(){const calls=[];let sequence=0;const query=async(sql,values=[])=>{calls.push({sql,values});if(sql.includes("UPDATE")&&sql.includes("balabase_recovery_watermark"))return {rows:[{committed_sequence:++sequence,committed_at:new Date().toISOString()}],rowCount:1};if(sql.includes("SELECT user_id"))return {rows:[{user_id:"user-1",created_at:new Date("2026-01-01"),expires_at:new Date("2027-01-01")}],rowCount:1};return {rows:[],rowCount:1};};return {calls,query,connect:async()=>({query,release(){}})};}
test("PostgresSessionStore stores only token hashes and retrieves sessions",async()=>{
 const p=pool(),s=new PostgresSessionStore({pool:p}),hash="a".repeat(64);
 assert.equal(await s.create(hash,{userId:"user-1",createdAt:"2026-01-01T00:00:00.000Z",expiresAt:"2027-01-01T00:00:00.000Z"}),true);
 const insert=p.calls.find(x=>x.sql.includes('INSERT INTO')&&x.sql.includes('"sessions"'));
 assert.ok(insert);assert.equal(insert.values[0],hash);assert.equal(insert.values[1],"user-1");
 const ddl=p.calls.find(x=>x.sql.includes('CREATE TABLE IF NOT EXISTS')&&x.sql.includes('"sessions"'));
 assert.match(ddl.sql,/FOREIGN KEY\(user_id\)/);
 assert.match(ddl.sql,/ON DELETE CASCADE/);
 assert.equal((await s.get(hash)).userId,"user-1");
});
test("PostgresSessionStore rejects malformed token hashes",async()=>{
 const s=new PostgresSessionStore({pool:pool()});
 await assert.rejects(()=>s.create("raw-token",{userId:"u",createdAt:"2026-01-01",expiresAt:"2027-01-01"}),/Invalid session token hash/);
});
