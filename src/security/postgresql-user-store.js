import { randomUUID } from "node:crypto";

export class PostgreSQLUserStore {
  constructor(pool) {
    if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL query pool is required.");
    this.pool = pool;
    this.ready = this.initialize();
  }

  async initialize() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS balabase_users (
        id TEXT PRIMARY KEY,
        email TEXT,
        normalized_email TEXT UNIQUE,
        phone_number TEXT,
        normalized_phone_number TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
        email_verified_at BIGINT,
        phone_verified_at BIGINT,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        CHECK (normalized_email IS NOT NULL OR normalized_phone_number IS NOT NULL)
      );
      CREATE INDEX IF NOT EXISTS idx_balabase_users_status ON balabase_users(status);
      CREATE INDEX IF NOT EXISTS idx_balabase_users_created_at ON balabase_users(created_at);
    `);
  }

  normalizeEmail(email) {
    if (typeof email !== "string") throw Object.assign(new Error("A valid email address is required."), { code: "INVALID_EMAIL" });
    const value = email.trim().toLowerCase();
    if (value.length > 254 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value)) throw Object.assign(new Error("A valid email address is required."), { code: "INVALID_EMAIL" });
    return value;
  }

  normalizePhoneNumber(phone) {
    if (typeof phone !== "string" || phone.length > 40) throw Object.assign(new Error("Use international E.164 format with a country code."), { code: "INVALID_PHONE_NUMBER" });
    const value = phone.trim().replace(/[\\s().-]/g, "");
    if (!/^\\+[1-9]\\d{7,14}$/.test(value)) throw Object.assign(new Error("Use international E.164 format with a country code."), { code: "INVALID_PHONE_NUMBER" });
    return value;
  }

  validatePasswordHash(hash) {
    if (typeof hash !== "string" || !/^balabase-scrypt-v1\\$[a-f0-9]{32}\\$[a-f0-9]{128}$/.test(hash)) throw Object.assign(new Error("A valid BalaBase password hash is required."), { code: "INVALID_PASSWORD_HASH" });
  }

  publicUser(row) {
    if (!row) return null;
    return {
      id: row.id, email: row.email ?? null, phoneNumber: row.phone_number ?? null,
      status: row.status, emailVerified: row.email_verified_at !== null,
      emailVerifiedAt: row.email_verified_at ?? null, phoneVerified: row.phone_verified_at !== null,
      phoneVerifiedAt: row.phone_verified_at ?? null, createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    };
  }

  async createUser({ email = null, phoneNumber = null, passwordHash } = {}) {
    await this.ready;
    const normalizedEmail = email == null || email === "" ? null : this.normalizeEmail(email);
    const normalizedPhone = phoneNumber == null || phoneNumber === "" ? null : this.normalizePhoneNumber(phoneNumber);
    if (!normalizedEmail && !normalizedPhone) throw Object.assign(new Error("An email address or phone number is required."), { code: "CONTACT_REQUIRED" });
    this.validatePasswordHash(passwordHash);
    const now = Date.now(), id = randomUUID();
    try {
      const result = await this.pool.query(`
        INSERT INTO balabase_users (id,email,normalized_email,phone_number,normalized_phone_number,password_hash,status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$7)
        RETURNING id,email,phone_number,status,email_verified_at,phone_verified_at,created_at,updated_at
      `, [id, normalizedEmail ? email.trim() : null, normalizedEmail, normalizedPhone, normalizedPhone, passwordHash, now]);
      return this.publicUser(result.rows[0]);
    } catch (error) {
      if (error.code === "23505") {
        if (normalizedEmail && await this.getUserByEmail(normalizedEmail)) throw Object.assign(new Error("An account with this email already exists."), { code: "EMAIL_ALREADY_EXISTS" });
        if (normalizedPhone && await this.getUserByPhone(normalizedPhone)) throw Object.assign(new Error("An account with this phone number already exists."), { code: "PHONE_ALREADY_EXISTS" });
      }
      throw error;
    }
  }

  async getUserById(id) { await this.ready; const r=await this.pool.query("SELECT id,email,phone_number,status,email_verified_at,phone_verified_at,created_at,updated_at FROM balabase_users WHERE id=$1",[id]); return this.publicUser(r.rows[0]); }
  async getUserByEmail(email) { await this.ready; const r=await this.pool.query("SELECT id,email,phone_number,status,email_verified_at,phone_verified_at,created_at,updated_at FROM balabase_users WHERE normalized_email=$1",[this.normalizeEmail(email)]); return this.publicUser(r.rows[0]); }
  async getUserByPhone(phone) { await this.ready; const r=await this.pool.query("SELECT id,email,phone_number,status,email_verified_at,phone_verified_at,created_at,updated_at FROM balabase_users WHERE normalized_phone_number=$1",[this.normalizePhoneNumber(phone)]); return this.publicUser(r.rows[0]); }
  async getCredentialByEmail(email) { await this.ready; const r=await this.pool.query("SELECT id,email,phone_number,password_hash,status,email_verified_at,phone_verified_at FROM balabase_users WHERE normalized_email=$1",[this.normalizeEmail(email)]); return r.rows[0] ?? null; }
  async getCredentialByPhone(phone) { await this.ready; const r=await this.pool.query("SELECT id,email,phone_number,password_hash,status,email_verified_at,phone_verified_at FROM balabase_users WHERE normalized_phone_number=$1",[this.normalizePhoneNumber(phone)]); return r.rows[0] ?? null; }
  async updatePasswordHash(id, hash) { await this.ready; this.validatePasswordHash(hash); const r=await this.pool.query("UPDATE balabase_users SET password_hash=$1,updated_at=$2 WHERE id=$3",[hash,Date.now(),id]); if (!r.rowCount) throw Object.assign(new Error("User account was not found."),{code:"USER_NOT_FOUND"}); return this.getUserById(id); }
  async updateStatus(id,status) { await this.ready; if (!["active","disabled"].includes(status)) throw Object.assign(new Error("Invalid account status."),{code:"INVALID_STATUS"}); const r=await this.pool.query("UPDATE balabase_users SET status=$1,updated_at=$2 WHERE id=$3",[status,Date.now(),id]); if (!r.rowCount) throw Object.assign(new Error("User account was not found."),{code:"USER_NOT_FOUND"}); return this.getUserById(id); }
  async verifyEmail(id) { await this.ready; const r=await this.pool.query("UPDATE balabase_users SET email_verified_at=COALESCE(email_verified_at,$1),updated_at=$1 WHERE id=$2 AND status='active' AND normalized_email IS NOT NULL RETURNING id",[Date.now(),id]); if (!r.rowCount) throw Object.assign(new Error("Email verification could not be completed."),{code:"EMAIL_VERIFICATION_FAILED"}); return this.getUserById(id); }
  async verifyPhoneNumber(id) { await this.ready; const r=await this.pool.query("UPDATE balabase_users SET phone_verified_at=COALESCE(phone_verified_at,$1),updated_at=$1 WHERE id=$2 AND status='active' AND normalized_phone_number IS NOT NULL RETURNING id",[Date.now(),id]); if (!r.rowCount) throw Object.assign(new Error("Phone verification could not be completed."),{code:"PHONE_VERIFICATION_FAILED"}); return this.getUserById(id); }
  async checkConnection() { await this.ready; const r=await this.pool.query("SELECT 1 AS connected"); return r.rows[0]?.connected === 1 || r.rows[0]?.connected === "1"; }
  async close() {}
}
