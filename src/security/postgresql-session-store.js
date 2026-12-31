import { SessionStore } from "./session-store.js";

function validateTokenHash(tokenHash) {
  if (typeof tokenHash !== "string" || !/^[a-f0-9]{64}$/i.test(tokenHash)) {
    throw new TypeError("Invalid session token hash.");
  }
}

function validateUserId(userId) {
  if (typeof userId !== "string" || !userId.trim() || userId.length > 256) {
    throw new TypeError("Invalid user ID.");
  }
}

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
    validateTokenHash(tokenHash);
    if (!session || typeof session !== "object") throw new TypeError("A valid session is required.");
    validateUserId(session.userId);
    const created = Date.parse(session.createdAt);
    const expires = Date.parse(session.expiresAt);
    if (!Number.isFinite(created) || !Number.isFinite(expires) || expires <= created) {
      throw new TypeError("Invalid session timestamps.");
    }
    const createdAt = new Date(created).toISOString();
    const expiresAt = new Date(expires).toISOString();
    await this.pool.query("DELETE FROM balabase_sessions WHERE expires_at <= $1", [new Date().toISOString()]);
    await this.pool.query(`
      INSERT INTO balabase_sessions(token_hash,user_id,created_at,expires_at,session_id,device_name,user_agent,last_seen_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$3)
    `, [tokenHash,session.userId,createdAt,expiresAt,session.sessionId ?? null,
      typeof session.deviceName === "string" ? session.deviceName.slice(0,80) : null,
      typeof session.userAgent === "string" ? session.userAgent.slice(0,512) : null]);
    return true;
  }

  async get(tokenHash) {
    await this.ready;
    validateTokenHash(tokenHash);
    const now = new Date().toISOString();
    const result = await this.pool.query(`
      UPDATE balabase_sessions SET last_seen_at=$1
      WHERE token_hash=$2 AND expires_at > $1
      RETURNING user_id,created_at,expires_at,session_id,device_name,user_agent,last_seen_at
    `, [now,tokenHash]);
    const row = result.rows[0];
    if (!row) {
      await this.pool.query("DELETE FROM balabase_sessions WHERE token_hash=$1 AND expires_at <= $2", [tokenHash,now]);
      return null;
    }
    return {
      userId:row.user_id,createdAt:row.created_at,expiresAt:row.expires_at,
      sessionId:row.session_id,deviceName:row.device_name,userAgent:row.user_agent,
      lastSeenAt:row.last_seen_at,revoked:false
    };
  }

  async delete(tokenHash) {
    await this.ready;
    validateTokenHash(tokenHash);
    const result=await this.pool.query("DELETE FROM balabase_sessions WHERE token_hash=$1",[tokenHash]);
    return result.rowCount===1;
  }

  async deleteAllForUser(userId) {
    await this.ready;
    validateUserId(userId);
    await this.pool.query("DELETE FROM balabase_sessions WHERE user_id=$1",[userId]);
    return true;
  }

  async listForUser(userId) {
    await this.ready;
    validateUserId(userId);
    const result=await this.pool.query(`
      SELECT session_id AS "sessionId",device_name AS "deviceName",user_agent AS "userAgent",
      created_at AS "createdAt",expires_at AS "expiresAt",last_seen_at AS "lastSeenAt"
      FROM balabase_sessions WHERE user_id=$1 AND expires_at > $2 ORDER BY created_at DESC
    `,[userId,new Date().toISOString()]);
    return result.rows;
  }

  async deleteBySessionId(userId,sessionId) {
    await this.ready;
    validateUserId(userId);
    if (typeof sessionId !== "string" || !sessionId.trim()) throw new TypeError("A session ID is required.");
    const result=await this.pool.query("DELETE FROM balabase_sessions WHERE user_id=$1 AND session_id=$2",[userId,sessionId]);
    return result.rowCount===1;
  }

  async checkConnection() {
    await this.ready;
    const result=await this.pool.query("SELECT 1 AS connected");
    return result.rows[0]?.connected === 1 || result.rows[0]?.connected === "1";
  }

  async close() {}
}
