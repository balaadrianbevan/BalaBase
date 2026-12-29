/*
 * BALABASE EMAIL VERIFICATION SERVICE
 * Enumeration-resistant issuance and single-use account verification.
 * FOR THE GLORY OF YAHUAH
 */
import { EmailVerificationError } from "./email-verification-manager.js";
export class EmailVerificationServiceError extends Error {
  constructor(message, code = "EMAIL_VERIFICATION_SERVICE_ERROR") { super(message); this.name = "EmailVerificationServiceError"; this.code = code; }
}
export class BalaBaseEmailVerificationService {
  constructor({ userStore, verificationManager, delivery } = {}) {
    if (!userStore || typeof userStore.getUserByEmail !== "function" || typeof userStore.getUserById !== "function" || typeof userStore.verifyEmail !== "function") throw new EmailVerificationServiceError("A valid user store is required.", "INVALID_USER_STORE");
    if (!verificationManager || typeof verificationManager.createVerificationToken !== "function" || typeof verificationManager.consumeVerificationToken !== "function" || typeof verificationManager.invalidateUserTokens !== "function") throw new EmailVerificationServiceError("A valid verification manager is required.", "INVALID_VERIFICATION_MANAGER");
    if (!delivery || typeof delivery.sendEmailVerification !== "function") throw new EmailVerificationServiceError("A trusted email verification delivery service is required.", "INVALID_DELIVERY_SERVICE");
    this.userStore = userStore; this.verificationManager = verificationManager; this.delivery = delivery;
  }
  normalizeEmail(email) {
    if (typeof email !== "string" || email.length > 254) throw new EmailVerificationServiceError("A valid email address is required.", "INVALID_EMAIL");
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new EmailVerificationServiceError("A valid email address is required.", "INVALID_EMAIL");
    return normalized;
  }
  async requestVerification(email) {
    const normalizedEmail = this.normalizeEmail(email);
    const publicResponse = Object.freeze({ success: true, message: "If an eligible account exists, verification instructions will be sent." });
    const user = await this.userStore.getUserByEmail(normalizedEmail);
    if (!user || !user.id || user.status !== "active" || user.emailVerifiedAt || user.email_verified_at) return publicResponse;
    const challenge = await this.verificationManager.createVerificationToken(user.id);
    try { await this.delivery.sendEmailVerification({ email: normalizedEmail, token: challenge.token, expiresAt: challenge.expiresAt }); }
    catch { await this.verificationManager.invalidateUserTokens(user.id); }
    return publicResponse;
  }
  async verifyEmail(token) {
    let challenge;
    try { challenge = await this.verificationManager.consumeVerificationToken(token); }
    catch (error) {
      if (error instanceof EmailVerificationError || error.code === "INVALID_OR_EXPIRED_VERIFICATION") throw new EmailVerificationServiceError("The verification link is invalid or expired.", "INVALID_OR_EXPIRED_VERIFICATION");
      throw error;
    }
    const user = await this.userStore.getUserById(challenge.userId);
    if (!user || user.status !== "active") throw new EmailVerificationServiceError("The verification link is invalid or expired.", "INVALID_OR_EXPIRED_VERIFICATION");
    if (user.emailVerifiedAt || user.email_verified_at) {
      return { success: true, alreadyVerified: true, userId: challenge.userId };
    }
    await this.userStore.verifyEmail(challenge.userId);
    return { success: true, alreadyVerified: false, userId: challenge.userId };
  }
}
