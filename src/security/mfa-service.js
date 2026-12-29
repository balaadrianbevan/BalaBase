/*
 * BALABASE MFA SERVICE
 * Coordinates TOTP enrollment, verification, recovery, and disablement.
 */

import {
  decryptTotpSecret,
  encryptTotpSecret,
  findMatchingTotpCounter,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode
} from "./mfa-cryptography.js";

export class MfaServiceError extends Error {
  constructor(message, code = "MFA_SERVICE_ERROR") {
    super(message);
    this.name = "MfaServiceError";
    this.code = code;
  }
}

export class BalaBaseMfaService {
  constructor({ store, encryptionKey, issuer = "BalaBase" } = {}) {
    if (
      !store ||
      typeof store.get !== "function" ||
      typeof store.savePending !== "function" ||
      typeof store.activate !== "function" ||
      typeof store.consumeTotpCounter !== "function" ||
      typeof store.consumeRecoveryCode !== "function" ||
      typeof store.disable !== "function"
    ) {
      throw new MfaServiceError("A valid persistent MFA store is required.", "INVALID_MFA_STORE");
    }
    if (typeof encryptionKey !== "string" || !/^[a-f0-9]{64}$/i.test(encryptionKey)) {
      throw new MfaServiceError(
        "BALABASE_MFA_ENCRYPTION_KEY must be a 32-byte hexadecimal key.",
        "MFA_ENCRYPTION_KEY_REQUIRED"
      );
    }
    if (typeof issuer !== "string" || !issuer.trim() || issuer.length > 64) {
      throw new MfaServiceError("A valid MFA issuer is required.", "INVALID_MFA_ISSUER");
    }
    this.store = store;
    this.encryptionKey = encryptionKey;
    this.issuer = issuer;
  }

  validateUserId(userId) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256) {
      throw new MfaServiceError("A valid user ID is required.", "INVALID_USER_ID");
    }
  }

  beginEnrollment(userId) {
    this.validateUserId(userId);
    const existing = this.store.get(userId);
    if (existing?.enabled) {
      throw new MfaServiceError(
        "Disable the existing MFA factor with a valid second factor before enrolling a replacement.",
        "MFA_ALREADY_ENABLED"
      );
    }
    const secret = generateTotpSecret();
    const encryptedSecret = encryptTotpSecret(secret, this.encryptionKey);
    this.store.savePending(userId, encryptedSecret);
    const label = encodeURIComponent(`${this.issuer}:${userId}`);
    const query = new URLSearchParams({
      secret,
      issuer: this.issuer,
      algorithm: "SHA1",
      digits: "6",
      period: "30"
    });
    return {
      secret,
      otpauthUrl: `otpauth://totp/${label}?${query.toString()}`,
      message: "Add this account to an authenticator app, then confirm with its current code."
    };
  }

  confirmEnrollment(userId, code, timestampMs = Date.now()) {
    this.validateUserId(userId);
    const credential = this.store.get(userId);
    if (!credential || credential.enabled) {
      throw new MfaServiceError("MFA enrollment is unavailable.", "MFA_ENROLLMENT_UNAVAILABLE");
    }
    const secret = decryptTotpSecret(credential.encryptedSecret, this.encryptionKey);
    const counter = findMatchingTotpCounter(secret, code, timestampMs);
    if (counter === null) {
      throw new MfaServiceError("The authenticator code is invalid or expired.", "INVALID_MFA_CODE");
    }
    const recoveryCodes = generateRecoveryCodes();
    this.store.activate(
      userId,
      recoveryCodes.map(hashRecoveryCode),
      counter
    );
    return {
      success: true,
      recoveryCodes,
      warning: "Save these recovery codes securely. Each code can be used once and will not be shown again."
    };
  }

  verifySecondFactor(userId, code, timestampMs = Date.now()) {
    this.validateUserId(userId);
    const credential = this.store.get(userId);
    if (!credential || !credential.enabled) return false;
    const secret = decryptTotpSecret(credential.encryptedSecret, this.encryptionKey);
    const counter = findMatchingTotpCounter(secret, code, timestampMs);
    if (counter !== null) {
      return this.store.consumeTotpCounter(userId, counter);
    }
    try {
      return this.store.consumeRecoveryCode(userId, hashRecoveryCode(code));
    } catch {
      return false;
    }
  }

  async disableWithRevocation(
    userId,
    code,
    { revokeRefreshTokens, revokeSessions } = {},
    timestampMs = Date.now()
  ) {
    this.validateUserId(userId);
    if (!this.verifySecondFactor(userId, code, timestampMs)) {
      throw new MfaServiceError(
        "A valid authenticator or unused recovery code is required.",
        "MFA_VERIFICATION_REQUIRED"
      );
    }
    if (typeof revokeRefreshTokens !== "function" || typeof revokeSessions !== "function") {
      throw new MfaServiceError(
        "Session revocation is required before MFA can be disabled.",
        "MFA_REVOCATION_REQUIRED"
      );
    }

    // Keep MFA enabled unless every existing authentication path has
    // been revoked successfully. The one-time factor is consumed first
    // to prevent replay while the revocation sequence is in progress.
    await revokeRefreshTokens(userId);
    await revokeSessions(userId);
    this.store.disable(userId);
    return { success: true };
  }

  disable(userId, code, timestampMs = Date.now()) {
    if (!this.verifySecondFactor(userId, code, timestampMs)) {
      throw new MfaServiceError("A valid authenticator or unused recovery code is required.", "MFA_VERIFICATION_REQUIRED");
    }
    this.store.disable(userId);
    return { success: true };
  }
}
