import test from "node:test";
import assert from "node:assert/strict";
import {PostgresUserStore} from "./postgres-platform-stores.js";
function pool() {
 const calls=[];
 let sequence=0;
 const query=async(sql,values=[])=>{calls.push({sql,values}); if(sql.includes("UPDATE")&&sql.includes("balabase_recovery_watermark")) return {rows:[{committed_sequence:++sequence,committed_at:new Date().toISOString()}],rowCount:1}; if(sql.includes("INSERT INTO")&&sql.includes('"users"')) return {rows:[{id:values[0],email:values[1],status:"active",email_verified_at:null,created_at:values[4],updated_at:values[4]}],rowCount:1}; if(sql.includes("SELECT id,email,status")) return {rows:[],rowCount:0}; return {rows:[],rowCount:1};};
 return {calls,query,connect:async()=>({query,release(){}})};}
test("PostgresUserStore creates schema and parameterized user rows",async()=>{
 const p=pool(),s=new PostgresUserStore({pool:p});
 const u=await s.createUser({email:"Person@example.test",passwordHash:"balabase-scrypt-v1$"+"a".repeat(32)+"$"+"b".repeat(128)});
 assert.equal(u.email,"Person@example.test");
 const insert=p.calls.find(x=>x.sql.includes('INSERT INTO')&&x.sql.includes('"users"'));
 assert.ok(insert); assert.equal(insert.values[2],"person@example.test");
 assert.ok(p.calls.some(x=>x.sql.includes("CREATE TABLE IF NOT EXISTS")));
});
test("PostgresUserStore reports whether an account was deleted", async () => {
 const calls=[];
 let sequence=0;
 const query=async(sql,values=[])=>{
  calls.push({sql,values});
  if(sql.includes('DELETE FROM')&&sql.includes('"users"')) return {rows:[],rowCount:1};
  if(sql.includes("UPDATE")&&sql.includes("balabase_recovery_watermark")) {
   return {rows:[{committed_sequence:++sequence,committed_at:new Date().toISOString()}],rowCount:1};
  }
  return {rows:[],rowCount:1};
 };
 const p={query,connect:async()=>({query,release(){}})};
 const s=new PostgresUserStore({pool:p});
 assert.equal(await s.deleteUser("user-1"),true);
 assert.ok(calls.some(x=>x.sql.includes('DELETE FROM')&&x.values[0]==="user-1"));
});

test("PostgresUserStore rejects invalid email and password hashes",async()=>{
 const s=new PostgresUserStore({pool:pool()});
 await assert.rejects(()=>s.createUser({email:"bad",passwordHash:"bad"}),e=>e.code==="INVALID_EMAIL");
 await assert.rejects(()=>s.createUser({email:"a@b.test",passwordHash:"bad"}),e=>e.code==="INVALID_PASSWORD_HASH");
});
