/*
 * BALABASE AUTHENTICATION AND PROJECT SQLITE -> POSTGRESQL MIGRATION
 * Read-only sources; dry-run by default; restartable and row-verified.
 * Source databases are never modified or deleted.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PostgresUserStore, PostgresSessionStore, PostgresProjectStore } from "../src/security/postgres-platform-stores.js";
import { PostgresDatabaseShardMigrationRecoveryAuditStore } from "../src/storage/postgres-migration-recovery-audit-store.js";

function quoteSchema(value) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{0,62}$/.test(value)) throw new Error("Invalid PostgreSQL schema name.");
  return '"' + value + '"';
}
function rows(db, table) {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)) throw new Error("Required source table is missing: " + table);
  return db.prepare('SELECT * FROM "' + table + '"').all();
}
function sameTime(a,b) { return new Date(a).getTime() === new Date(b).getTime(); }
function sameNumber(a,b) { return a == null ? b == null : b != null && Number(a) === Number(b); }
function sameJson(a,b) { return JSON.stringify(typeof a === "string" ? JSON.parse(a) : a) === JSON.stringify(typeof b === "string" ? JSON.parse(b) : b); }
function verify(ok, table, id) { if (!ok) throw new Error("Migration conflict or row verification failure: " + table + "/" + id); }

export async function migrateAuthPlatformStores({
  apply = false,
  connectionString = process.env.BALABASE_POSTGRES_URL,
  schemaName = process.env.BALABASE_POSTGRES_SCHEMA || "balabase",
  sourcePaths = {
    users: process.env.BALABASE_USERS_DATABASE_PATH || "./data/balabase-users.sqlite",
    sessions: process.env.BALABASE_SESSIONS_DATABASE_PATH || "./data/balabase-sessions.sqlite",
    projects: process.env.BALABASE_PROJECTS_PATH || "./data/balabase-projects.sqlite",
    audit: process.env.BALABASE_MIGRATION_RECOVERY_AUDIT_PATH || "./data/balabase-migration-recovery-audit.sqlite"
  },
  pool: suppliedPool = null
} = {}) {
  if (typeof connectionString !== "string" || !connectionString.trim()) throw new Error("BALABASE_POSTGRES_URL is required.");
  const schema = quoteSchema(schemaName);
  for (const key of ["users","sessions","projects","audit"]) if (typeof sourcePaths?.[key] !== "string" || !sourcePaths[key].trim()) throw new Error("Missing source database path: " + key);
  if (apply && process.env.BALABASE_MIGRATION_WRITES_PAUSED !== "true") throw new Error("Apply mode requires BALABASE_MIGRATION_WRITES_PAUSED=true.");
  if (apply && process.env.NODE_ENV === "production" && process.env.BALABASE_ALLOW_STORAGE_MIGRATION !== "true") throw new Error("Production migration requires BALABASE_ALLOW_STORAGE_MIGRATION=true.");

  const dbs = {};
  const ownsPool = !suppliedPool;
  const pool = suppliedPool || new Pool({ connectionString, max: 3, connectionTimeoutMillis: 5000 });
  let client = null, began = false, failure = null;
  try {
    for (const [key,path] of Object.entries(sourcePaths)) {
      const db = new DatabaseSync(resolve(path), { readOnly: true });
      dbs[key] = db;
      if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("SQLite integrity check failed: " + key);
    }
    const source = {
      users: rows(dbs.users,"users"),
      sessions: rows(dbs.sessions,"sessions"),
      projects: rows(dbs.projects,"projects"),
      members: rows(dbs.projects,"project_members"),
      audit: rows(dbs.audit,"database_shard_migration_recovery_audit")
    };
    const stores = [
      new PostgresUserStore({pool,schemaName}),
      new PostgresSessionStore({pool,schemaName}),
      new PostgresProjectStore({pool,schemaName}),
      new PostgresDatabaseShardMigrationRecoveryAuditStore({pool,schemaName})
    ];
    // Serialize DDL initialization; concurrent CREATE SCHEMA IF NOT EXISTS
    // calls can race on PostgreSQL's namespace uniqueness constraint.
    for (const store of stores) {
      if (await store.checkConnection() !== true) throw new Error("PostgreSQL target initialization failed.");
    }

    const counts = Object.fromEntries(Object.entries(source).map(([key,value]) => [key,value.length]));
    const summary = {mode:apply ? "apply" : "dry-run",sourcePaths:Object.fromEntries(Object.entries(sourcePaths).map(([k,v])=>[k,resolve(v)])),targetSchema:schemaName,sourceRows:counts,sourcePreserved:true,applied:false,verified:false};
    if (!apply) { console.log(JSON.stringify(summary,null,2)); return summary; }

    client = await pool.connect();
    await client.query("BEGIN"); began = true;
    const table = name => schema + '."' + name + '"';

    for (const r of source.users) {
      await client.query(`INSERT INTO ${table("users")}(id,email,normalized_email,password_hash,status,email_verified_at,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,[r.id,r.email,r.normalized_email,r.password_hash,r.status,r.email_verified_at,r.created_at,r.updated_at]);
      const t=(await client.query(`SELECT * FROM ${table("users")} WHERE id=$1`,[r.id])).rows[0];
      verify(t&&t.email===r.email&&t.normalized_email===r.normalized_email&&t.password_hash===r.password_hash&&t.status===r.status&&sameNumber(t.email_verified_at,r.email_verified_at)&&sameNumber(t.created_at,r.created_at)&&sameNumber(t.updated_at,r.updated_at),"users",r.id);
    }
    for (const r of source.projects) {
      await client.query(`INSERT INTO ${table("projects")}(id,name,owner_user_id,created_at,updated_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING`,[r.id,r.name,r.owner_user_id,r.created_at,r.updated_at]);
      const t=(await client.query(`SELECT * FROM ${table("projects")} WHERE id=$1`,[r.id])).rows[0];
      verify(t&&t.name===r.name&&t.owner_user_id===r.owner_user_id&&sameNumber(t.created_at,r.created_at)&&sameNumber(t.updated_at,r.updated_at),"projects",r.id);
    }
    for (const r of source.members) {
      await client.query(`INSERT INTO ${table("project_members")}(project_id,user_id,role,created_at) VALUES($1,$2,$3,$4) ON CONFLICT(project_id,user_id) DO NOTHING`,[r.project_id,r.user_id,r.role,r.created_at]);
      const t=(await client.query(`SELECT * FROM ${table("project_members")} WHERE project_id=$1 AND user_id=$2`,[r.project_id,r.user_id])).rows[0];
      verify(t&&t.role===r.role&&sameNumber(t.created_at,r.created_at),"project_members",r.project_id+"/"+r.user_id);
    }
    for (const r of source.sessions) {
      await client.query(`INSERT INTO ${table("sessions")}(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(token_hash) DO NOTHING`,[r.token_hash,r.user_id,r.created_at,r.expires_at]);
      const t=(await client.query(`SELECT * FROM ${table("sessions")} WHERE token_hash=$1`,[r.token_hash])).rows[0];
      verify(t&&t.user_id===r.user_id&&sameTime(t.created_at,r.created_at)&&sameTime(t.expires_at,r.expires_at),"sessions",r.token_hash);
    }
    for (const r of source.audit) {
      await client.query(`INSERT INTO ${table("database_shard_migration_recovery_audit")}(id,actor_user_id,project_id,resource_id,event_type,permission,decision,outcome,error_code,metadata_json,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11) ON CONFLICT(id) DO NOTHING`,[r.id,r.actor_user_id,r.project_id,r.resource_id,r.event_type,r.permission,r.decision,r.outcome,r.error_code,r.metadata_json,r.created_at]);
      const t=(await client.query(`SELECT * FROM ${table("database_shard_migration_recovery_audit")} WHERE id=$1`,[r.id])).rows[0];
      verify(t&&t.actor_user_id===r.actor_user_id&&t.project_id===r.project_id&&t.resource_id===r.resource_id&&t.event_type===r.event_type&&t.permission===r.permission&&t.decision===r.decision&&t.outcome===r.outcome&&t.error_code===r.error_code&&sameJson(t.metadata_json,r.metadata_json)&&sameTime(t.created_at,r.created_at),"migration_audit",r.id);
    }
    await client.query("COMMIT"); began = false;
    summary.applied = true; summary.verified = true;
    console.log(JSON.stringify(summary,null,2));
    return summary;
  } catch (error) {
    failure = error;
    if (began) { try { await client.query("ROLLBACK"); } catch (rollbackError) { failure = new AggregateError([error,rollbackError],"Migration and rollback both failed."); } }
  } finally {
    client?.release();
    for (const db of Object.values(dbs)) { try { db.close(); } catch {} }
    if (ownsPool) await pool.end();
  }
  if (failure) throw failure;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const apply = process.argv.includes("--apply");
  await migrateAuthPlatformStores({apply});
  if (!apply) console.log("Dry run only; source databases remain unchanged.");
}
