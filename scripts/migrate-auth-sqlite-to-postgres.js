import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import process from "node:process";
import pg from "pg";

const { Pool } = pg;
const apply = process.argv.includes("--apply");
const usersPath = process.env.BALABASE_AUTH_SQLITE_USERS_PATH;
const sessionsPath = process.env.BALABASE_AUTH_SQLITE_SESSIONS_PATH;
const connectionString = process.env.BALABASE_AUTH_DATABASE_URL;

if (!usersPath || !sessionsPath || !connectionString) {
  throw new Error("Set BALABASE_AUTH_SQLITE_USERS_PATH, BALABASE_AUTH_SQLITE_SESSIONS_PATH and BALABASE_AUTH_DATABASE_URL.");
}
for (const file of [usersPath, sessionsPath]) {
  if (!existsSync(file)) throw new Error(`SQLite source file does not exist: ${file}`);
}

const usersDb = new DatabaseSync(usersPath, { readOnly: true });
const sessionsDb = new DatabaseSync(sessionsPath, { readOnly: true });
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 });

function tableRows(db, table, requiredColumns) {
  const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
  for (const column of requiredColumns) {
    if (!columns.has(column)) throw new Error(`SQLite table ${table} is missing required column ${column}.`);
  }
  return db.prepare(`SELECT * FROM ${table}`).all();
}

try {
  const users = tableRows(usersDb, "users", [
    "id","email","normalized_email","phone_number","normalized_phone_number",
    "password_hash","status","email_verified_at","phone_verified_at","created_at","updated_at"
  ]);
  const sessions = tableRows(sessionsDb, "sessions", [
    "token_hash","user_id","created_at","expires_at","session_id","device_name","user_agent","last_seen_at"
  ]);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let insertedUsers = 0, existingUsers = 0, insertedSessions = 0, existingSessions = 0;

    for (const user of users) {
      const existing = await client.query(
        "SELECT id,email,normalized_email,phone_number,normalized_phone_number,password_hash,status FROM balabase_users WHERE id=$1 OR ($2::text IS NOT NULL AND normalized_email=$2) OR ($3::text IS NOT NULL AND normalized_phone_number=$3)",
        [user.id,user.normalized_email,user.normalized_phone_number]
      );
      if (existing.rows.length) {
        const match = existing.rows.find(row => row.id === user.id);
        if (!match || match.email !== user.email || match.normalized_email !== user.normalized_email ||
            match.phone_number !== user.phone_number || match.normalized_phone_number !== user.normalized_phone_number ||
            match.password_hash !== user.password_hash || match.status !== user.status) {
          throw new Error("Account identity conflict detected; migration stopped without overwriting existing accounts.");
        }
        existingUsers++;
        continue;
      }
      if (apply) {
        await client.query(`
          INSERT INTO balabase_users(id,email,normalized_email,phone_number,normalized_phone_number,password_hash,status,email_verified_at,phone_verified_at,created_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        `,[user.id,user.email,user.normalized_email,user.phone_number,user.normalized_phone_number,
          user.password_hash,user.status,user.email_verified_at,user.phone_verified_at,user.created_at,user.updated_at]);
      }
      insertedUsers++;
    }

    for (const session of sessions) {
      const existing = await client.query(
        "SELECT token_hash,user_id,created_at,expires_at,session_id FROM balabase_sessions WHERE token_hash=$1",
        [session.token_hash]
      );
      if (existing.rows.length) {
        const row=existing.rows[0];
        if (row.user_id !== session.user_id || row.expires_at !== session.expires_at) {
          throw new Error("Session identity conflict detected; migration stopped without overwriting existing sessions.");
        }
        existingSessions++;
        continue;
      }
      const owner = await client.query("SELECT id FROM balabase_users WHERE id=$1",[session.user_id]);
      if (!owner.rowCount) throw new Error("A source session references an account absent from the target database.");
      if (apply) {
        await client.query(`
          INSERT INTO balabase_sessions(token_hash,user_id,created_at,expires_at,session_id,device_name,user_agent,last_seen_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        `,[session.token_hash,session.user_id,session.created_at,session.expires_at,
          session.session_id,session.device_name,session.user_agent,session.last_seen_at]);
      }
      insertedSessions++;
    }

    if (apply) await client.query("COMMIT");
    else await client.query("ROLLBACK");

    process.stdout.write(JSON.stringify({
      mode: apply ? "applied" : "dry-run",
      sourceUsers: users.length, sourceSessions: sessions.length,
      insertedUsers: apply ? insertedUsers : 0, existingUsers,
      wouldInsertUsers: apply ? 0 : insertedUsers,
      insertedSessions: apply ? insertedSessions : 0, existingSessions,
      wouldInsertSessions: apply ? 0 : insertedSessions,
      sourceFilesPreserved: true, passwordHashesCopiedWithoutDecryption: true
    }) + "\n");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
} finally {
  usersDb.close();
  sessionsDb.close();
  await pool.end();
}
