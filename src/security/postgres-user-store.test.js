import test from "node:test";
import assert from "node:assert/strict";
import {PostgresUserStore} from "./postgres-platform-stores.js";
function pool() {
 const calls=[];
 return {calls,query:async(sql,values=[])=>{calls.push({sql,values}); if(sql.includes("INSERT INTO")&&sql.includes('"users"')) return {rows:[{id:values[0],email:values[1],status:"active",email_verified_at:null,created_at:values[4],updated_at:values[4]}],rowCount:1}; if(sql.includes("SELECT id,email,status")) return {rows:[],rowCount:0}; return {rows:[],rowCount:1};},connect:async()=>({query:async()=>({rows:[],rowCount:1}),release(){}})};}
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
 const p={
  query:async(sql,values=[])=>{
   calls.push({sql,values});
   if(sql.includes('DELETE FROM')&&sql.includes('"users"')) return {rows:[],rowCount:1};
   return {rows:[],rowCount:1};
  },
  connect:async()=>({query:async()=>({rows:[],rowCount:1}),release(){}})
 };
 const s=new PostgresUserStore({pool:p});
 assert.equal(await s.deleteUser("user-1"),true);
 assert.ok(calls.some(x=>x.sql.includes('DELETE FROM')&&x.values[0]==="user-1"));
});

test("PostgresUserStore rejects invalid email and password hashes",async()=>{
 const s=new PostgresUserStore({pool:pool()});
 await assert.rejects(()=>s.createUser({email:"bad",passwordHash:"bad"}),e=>e.code==="INVALID_EMAIL");
 await assert.rejects(()=>s.createUser({email:"a@b.test",passwordHash:"bad"}),e=>e.code==="INVALID_PASSWORD_HASH");
});
