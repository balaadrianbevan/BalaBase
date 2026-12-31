import test from "node:test";
import assert from "node:assert/strict";
import { PostgreSQLUserStore } from "./postgresql-user-store.js";
import { PostgreSQLSessionStore } from "./postgresql-session-store.js";

function fakePool() {
  const calls = [];
  const users = new Map();
  const sessions = new Map();
  return {
    calls, users, sessions,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (/INSERT INTO balabase_users/i.test(sql)) {
        const [id,email,normalizedEmail,phone,normalizedPhone,passwordHash,,createdAt] = values;
        const row={id,email,normalized_email:normalizedEmail,phone_number:phone,normalized_phone_number:normalizedPhone,password_hash:passwordHash,status:"active",email_verified_at:null,phone_verified_at:null,created_at:createdAt,updated_at:createdAt};
        users.set(id,row); return {rows:[row],rowCount:1};
      }
      if (/SELECT .* FROM balabase_users WHERE normalized_email/i.test(sql)) {
        const row=[...users.values()].find(x=>x.normalized_email===values[0]);
        return {rows:row?[row]:[],rowCount:row?1:0};
      }
      if (/SELECT .* FROM balabase_users WHERE normalized_phone_number/i.test(sql)) {
        const row=[...users.values()].find(x=>x.normalized_phone_number===values[0]);
        return {rows:row?[row]:[],rowCount:row?1:0};
      }
      if (/SELECT .* FROM balabase_users WHERE id/i.test(sql)) {
        const row=users.get(values[0]); return {rows:row?[row]:[],rowCount:row?1:0};
      }
      if (/INSERT INTO balabase_sessions/i.test(sql)) {
        const [tokenHash,userId,createdAt,expiresAt,sessionId,deviceName,userAgent]=values;
        sessions.set(tokenHash,{user_id:userId,created_at:createdAt,expires_at:expiresAt,session_id:sessionId,device_name:deviceName,user_agent:userAgent,last_seen_at:createdAt});
        return {rows:[],rowCount:1};
      }
      if (/UPDATE balabase_sessions SET last_seen_at/i.test(sql)) {
        const row=sessions.get(values[1]);
        if (row && row.expires_at > values[0]) { row.last_seen_at=values[0]; return {rows:[row],rowCount:1}; }
        return {rows:[],rowCount:0};
      }
      if (/DELETE FROM balabase_sessions WHERE token_hash/i.test(sql)) {
        const existed=sessions.delete(values[0]); return {rows:[],rowCount:existed?1:0};
      }
      if (/SELECT 1 AS connected/i.test(sql) || /SELECT 1$/i.test(sql)) return {rows:[{connected:1}],rowCount:1};
      return {rows:[],rowCount:0};
    }
  };
}

test("PostgreSQL user store creates schema and persists normalized email identity", async () => {
  const pool=fakePool(), store=new PostgreSQLUserStore(pool);
  const created=await store.createUser({email:" Person@Example.com ",passwordHash:"balabase-scrypt-v1$"+"a".repeat(32)+"$"+"b".repeat(128)});
  assert.equal(created.email,"Person@Example.com");
  assert.equal((await store.getUserByEmail("PERSON@example.com")).id,created.id);
  assert.ok(pool.calls.some(x=>/CREATE TABLE IF NOT EXISTS balabase_users/.test(x.sql)));
});

test("PostgreSQL session store waits for user schema and stores only hashed tokens", async () => {
  const pool=fakePool();
  let userSchemaReady=false;
  const userReady=Promise.resolve().then(()=>{userSchemaReady=true;});
  const store=new PostgreSQLSessionStore(pool,userReady);
  const tokenHash="a".repeat(64);
  const createdAt = new Date(Date.now() - 1000).toISOString();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  await store.create(tokenHash,{userId:"user-1",sessionId:"11111111-1111-4111-8111-111111111111",createdAt,expiresAt,deviceName:"test",userAgent:"test"});
  const session=await store.get(tokenHash);
  assert.equal(userSchemaReady,true);
  assert.equal(session.userId,"user-1");
  assert.equal(session.revoked,false);
  const insert=pool.calls.find(x=>/INSERT INTO balabase_sessions/.test(x.sql));
  assert.equal(insert.values[0],tokenHash);
  assert.ok(!insert.values.includes("raw-session-token"));
});

test("PostgreSQL session store rejects malformed token hashes and does not return expired sessions", async () => {
  const pool=fakePool(), store=new PostgreSQLSessionStore(pool);
  await assert.rejects(store.get("not-a-sha256-hash"), /Invalid session token hash/);
  pool.sessions.set("c".repeat(64), {
    user_id:"user-expired",
    created_at:"2026-12-30T00:00:00.000Z",
    expires_at:"2026-12-30T00:01:00.000Z",
    session_id:"22222222-2222-4222-8222-222222222222",
    device_name:null,user_agent:null,last_seen_at:"2026-12-30T00:00:00.000Z"
  });
  assert.equal(await store.get("c".repeat(64)), null);
  assert.equal(pool.sessions.has("c".repeat(64)), false);
});
