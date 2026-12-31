import { SessionStore } from "./session-store.js";

export class PostgreSQLSessionStore extends SessionStore {
  constructor(pool, userStoreReady = Promise.resolve()) {
    super();
    if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL query pool is required.");
    this.pool = pool;
    this.ready = this.initialize(userStoreReady);
  }
  async initialize(userStoreReady) {
    await userStoreReady;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS balabase_sessions (
        token_hash CHAR(64) PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES balabase_users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        session_id UUID UNIQUE,
        device_name VARCHAR(80),
        user_agent VARCHAR(512),
        last_seen_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_balabase_sessions_user_id ON balabase_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_balabase_sessions_expires_at ON balabase_sessions(expires_at);
    `);
  }
  async create(tokenHash, session) {
    await this.ready;
    await this.pool.query(`INSERT INTO balabase_sessions(token_hash,user_id,created_at,expires_at,session_id,device_name,user_agent,last_seen_at) VALUES($1,$2,$3,$4,$5,$6,$7,$3)`,[tokenHash,session.userId,session.createdAt,session.expiresAt,session.sessionId ?? null,session.deviceName ?? null,session.userAgent ?? null]);
    return true;
  }
  async get(tokenHash) {
    await this.ready;
    const r=await this.pool.query("SELECT user_id,created_at,expires_at,session_id,device_name,user_agent,last_seen_at FROM balabase_sessions WHERE token_hash=$1",[tokenHash]);
    const row=r.rows[0]; if(!row)return null;
    return {userId:row.user_id,createdAt:row.created_at,expiresAt:row.expires_at,sessionId:row.session_id,deviceName:row.device_name,userAgent:row.user_agent,lastSeenAt:row.last_seen_at,revoked:false};
  }
  async delete(tokenHash) { await this.ready; const r=await this.pool.query("DELETE FROM balabase_sessions WHERE token_hash=$1",[tokenHash]); return r.rowCount===1; }
  async deleteAllForUser(userId) { await this.ready; await this.pool.query("DELETE FROM balabase_sessions WHERE user_id=$1",[userId]); return true; }
  async listForUser(userId) { await this.ready; const r=await this.pool.query("SELECT session_id AS \"sessionId\",device_name AS \"deviceName\",user_agent AS \"userAgent\",created_at AS \"createdAt\",expires_at AS \"expiresAt\",last_seen_at AS \"lastSeenAt\" FROM balabase_sessions WHERE user_id=$1 ORDER BY created_at DESC",[userId]); return r.rows; }
  async deleteBySessionId(userId,sessionId) { await this.ready; const r=await this.pool.query("DELETE FROM balabase_sessions WHERE user_id=$1 AND session_id=$2",[userId,sessionId]); return r.rowCount===1; }
  async checkConnection() { await this.ready; await this.pool.query("SELECT 1"); return true; }
}
