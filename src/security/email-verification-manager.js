/*
 * BALABASE EMAIL VERIFICATION MANAGER
 * Opaque, expiring, hashed, single-use verification tokens.
 * FOR THE GLORY OF YAHUAH
 */
import { randomBytes, createHash } from "node:crypto";
export class EmailVerificationError extends Error {
  constructor(message, code = "EMAIL_VERIFICATION_ERROR") { super(message); this.name = "EmailVerificationError"; this.code = code; }
}
export const EMAIL_VERIFICATION_CONFIG = Object.freeze({ TOKEN_BYTES: 32, EXPIRY_MS: 24 * 60 * 60 * 1000 });
export class BalaBaseEmailVerificationManager {
  constructor(store, options = {}) {
    if (!store || typeof store.create !== "function" || typeof store.consume !== "function" || typeof store.deleteAllForUser !== "function") throw new EmailVerificationError("A valid email verification store is required.", "INVALID_VERIFICATION_STORE");
    this.store = store; this.now = typeof options.now === "function" ? options.now : Date.now;
  }
  hashToken(token) { return createHash("sha256").update(token, "utf8").digest("hex"); }
  async createVerificationToken(userId) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256) throw new EmailVerificationError("A valid user ID is required.", "INVALID_USER_ID");
    const token = randomBytes(EMAIL_VERIFICATION_CONFIG.TOKEN_BYTES).toString("base64url");
    const createdAt = this.now(); const expiresAt = createdAt + EMAIL_VERIFICATION_CONFIG.EXPIRY_MS;
    await this.store.create({ tokenHash: this.hashToken(token), userId, createdAt, expiresAt });
    return { token, expiresAt };
  }
  async consumeVerificationToken(token) {
    if (typeof token !== "string" || token.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(token)) throw new EmailVerificationError("The verification link is invalid or expired.", "INVALID_OR_EXPIRED_VERIFICATION");
    const record = await this.store.consume(this.hashToken(token), this.now());
    if (!record || typeof record.userId !== "string" || !record.userId.trim()) throw new EmailVerificationError("The verification link is invalid or expired.", "INVALID_OR_EXPIRED_VERIFICATION");
    return { userId: record.userId };
  }
  async invalidateUserTokens(userId) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256) throw new EmailVerificationError("A valid user ID is required.", "INVALID_USER_ID");
    return this.store.deleteAllForUser(userId);
  }
}
