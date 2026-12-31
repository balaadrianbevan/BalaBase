/* BalaBase phone ownership verification: hashed, expiring, single-use OTPs. */
import { DatabaseSync } from "node:sqlite";
import { randomInt, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

export class PhoneVerificationError extends Error {
  constructor(message, code = "PHONE_VERIFICATION_ERROR", status = 400) {
    super(message); this.name = "PhoneVerificationError"; this.code = code; this.status = status;
  }
}
const TTL_MS = 10 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export class SQLitePhoneVerificationStore {
  constructor(databasePath = "./data/balabase-phone-verification.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) throw new TypeError("A valid phone-verification database path is required.");
    const file = databasePath === ":memory:" ? databasePath : path.resolve(databasePath);
    if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS phone_verification_challenges (
        user_id TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL CHECK(length(code_hash) = 64),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_phone_verification_created ON phone_verification_challenges(created_at);
      CREATE INDEX IF NOT EXISTS idx_phone_verification_expiry ON phone_verification_challenges(expires_at);
      CREATE TABLE IF NOT EXISTS phone_verification_requests (
        user_id TEXT NOT NULL,
        requested_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_phone_verification_requests_user_time
        ON phone_verification_requests(user_id, requested_at);
    `);
    if (file !== ":memory:") { try { chmodSync(file, 0o600); } catch {} }
  }
  create({ userId, codeHash, now, expiresAt }) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256 ||
        !/^[a-f0-9]{64}$/.test(codeHash) || !Number.isSafeInteger(now) ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= now) throw new TypeError("Invalid phone-verification challenge.");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM phone_verification_challenges WHERE expires_at <= ?").run(now);
      this.db.prepare("DELETE FROM phone_verification_requests WHERE requested_at <= ?").run(now - WINDOW_MS);
      const recent = this.db.prepare("SELECT requested_at FROM phone_verification_requests WHERE user_id = ? ORDER BY requested_at DESC LIMIT 1").get(userId);
      if (recent && now - recent.requested_at < COOLDOWN_MS) throw new PhoneVerificationError("Please wait before requesting another code.", "PHONE_VERIFICATION_RATE_LIMITED", 429);
      const count = this.db.prepare("SELECT COUNT(*) AS count FROM phone_verification_requests WHERE user_id = ? AND requested_at > ?").get(userId, now - WINDOW_MS).count;
      if (count >= MAX_PER_HOUR) throw new PhoneVerificationError("Verification request limit reached. Try again later.", "PHONE_VERIFICATION_RATE_LIMITED", 429);
      this.db.prepare("INSERT INTO phone_verification_requests(user_id,requested_at) VALUES(?,?)").run(userId, now);
      this.db.prepare("DELETE FROM phone_verification_challenges WHERE user_id = ?").run(userId);
      this.db.prepare("INSERT INTO phone_verification_challenges(user_id,code_hash,created_at,expires_at,attempts) VALUES(?,?,?,?,0)").run(userId, codeHash, now, expiresAt);
      this.db.exec("COMMIT");
      return true;
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch {} throw error; }
  }
  consume(userId, codeHash, now) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256 ||
        !/^[a-f0-9]{64}$/.test(codeHash) || !Number.isSafeInteger(now)) {
      throw new TypeError("Invalid phone-verification lookup.");
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT code_hash,expires_at,attempts FROM phone_verification_challenges WHERE user_id = ?").get(userId);
      if (!row || row.expires_at <= now) {
        this.db.prepare("DELETE FROM phone_verification_challenges WHERE user_id = ?").run(userId);
        this.db.exec("COMMIT"); return false;
      }
      const matches = timingSafeEqual(Buffer.from(row.code_hash, "hex"), Buffer.from(codeHash, "hex"));
      if (!matches) {
        if (row.attempts + 1 >= MAX_ATTEMPTS) this.db.prepare("DELETE FROM phone_verification_challenges WHERE user_id = ?").run(userId);
        else this.db.prepare("UPDATE phone_verification_challenges SET attempts = attempts + 1 WHERE user_id = ?").run(userId);
        this.db.exec("COMMIT"); return false;
      }
      this.db.prepare("DELETE FROM phone_verification_challenges WHERE user_id = ?").run(userId);
      this.db.exec("COMMIT"); return true;
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch {} throw error; }
  }
  invalidate(userId) { return this.db.prepare("DELETE FROM phone_verification_challenges WHERE user_id = ?").run(userId).changes > 0; }
  checkConnection() { return this.db.prepare("SELECT 1 AS connected").get()?.connected === 1; }
  close() { this.db.close(); }
}

export class BalaBasePhoneVerificationService {
  constructor({ userStore, store, delivery, verificationSecret, now = Date.now } = {}) {
    if (!userStore || typeof userStore.getUserByPhone !== "function" || typeof userStore.getUserById !== "function" || typeof userStore.verifyPhoneNumber !== "function") throw new TypeError("A valid phone user store is required.");
    if (!store || typeof store.create !== "function" || typeof store.consume !== "function" || typeof store.invalidate !== "function") throw new TypeError("A valid phone verification store is required.");
    if (!delivery || typeof delivery.sendPhoneVerification !== "function") throw new TypeError("A trusted phone verification delivery adapter is required.");
    if (typeof verificationSecret !== "string" || Buffer.byteLength(verificationSecret, "utf8") < 32) {
      throw new TypeError("A phone verification secret of at least 32 bytes is required.");
    }
    if (typeof now !== "function") throw new TypeError("A clock function is required.");
    this.userStore = userStore; this.store = store; this.delivery = delivery;
    this.verificationSecret = verificationSecret; this.now = now;
  }
  normalizePhoneNumber(value) {
    if (typeof value !== "string" || value.length > 40) throw new PhoneVerificationError("Use international E.164 phone format.", "INVALID_PHONE_NUMBER");
    const phone = value.trim().replace(/[\s().-]/g, "");
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new PhoneVerificationError("Use international E.164 phone format.", "INVALID_PHONE_NUMBER");
    return phone;
  }
  hash(code) { return createHmac("sha256", this.verificationSecret).update(code, "utf8").digest("hex"); }
  async requestVerification(phoneNumber) {
    const phone = this.normalizePhoneNumber(phoneNumber);
    const response = { success: true, message: "If this phone number belongs to an eligible account, a verification code will be sent." };
    const user = await this.userStore.getUserByPhone(phone);
    if (!user || user.status !== "active" || user.phoneVerified) return response;
    const now = this.now(), code = String(randomInt(100000, 1000000));
    this.store.create({ userId: user.id, codeHash: this.hash(code), now, expiresAt: now + TTL_MS });
    try { await this.delivery.sendPhoneVerification({ phoneNumber: phone, code, expiresAt: now + TTL_MS }); }
    catch { this.store.invalidate(user.id); }
    return response;
  }
  async verifyPhoneNumber(phoneNumber, code) {
    const phone = this.normalizePhoneNumber(phoneNumber);
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw new PhoneVerificationError("The verification code is invalid or expired.", "INVALID_OR_EXPIRED_PHONE_VERIFICATION");
    const user = await this.userStore.getUserByPhone(phone);
    if (!user || user.status !== "active" || user.phoneVerified) throw new PhoneVerificationError("The verification code is invalid or expired.", "INVALID_OR_EXPIRED_PHONE_VERIFICATION");
    const accepted = this.store.consume(user.id, this.hash(code), this.now());
    if (!accepted) throw new PhoneVerificationError("The verification code is invalid or expired.", "INVALID_OR_EXPIRED_PHONE_VERIFICATION");
    const verified = await this.userStore.verifyPhoneNumber(user.id);
    return { success: true, alreadyVerified: false, userId: verified.id };
  }
}
