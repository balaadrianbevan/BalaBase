/*
 * BALABASE REFRESH TOKEN SERVICE
 * Opaque random tokens, SHA-256 storage, rotation and replay-family revocation.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";

const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export class RefreshTokenError extends Error {
  constructor(message = "The refresh token is invalid or expired.", code = "INVALID_REFRESH_TOKEN", metadata = {}) {
    super(message);
    this.name = "RefreshTokenError";
    this.code = code;
    this.userId = metadata.userId || null;
    this.familyId = metadata.familyId || null;
  }
}

function hashToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function validateUserId(userId) {
  if (typeof userId !== "string" || !userId.trim() || userId.length > 256) {
    throw new TypeError("A valid user ID is required.");
  }
}

export class BalaBaseRefreshTokenService {
  constructor({ store, ttlMs = DEFAULT_TTL_MS, clock = () => Date.now() } = {}) {
    if (!store || typeof store.create !== "function" || typeof store.rotate !== "function" ||
        typeof store.revokeAllForUser !== "function") {
      throw new TypeError("A persistent refresh-token store is required.");
    }
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 90 * 24 * 60 * 60 * 1000) {
      throw new TypeError("Refresh-token lifetime must be between one minute and 90 days.");
    }
    if (typeof clock !== "function") throw new TypeError("A clock function is required.");
    this.store = store;
    this.ttlMs = ttlMs;
    this.clock = clock;
  }

  issue(userId, sessionId = null) {
    validateUserId(userId);
    const now = this.clock();
    const token = randomBytes(32).toString("base64url");
    const familyId = randomUUID();
    const expiresAt = new Date(now + this.ttlMs).toISOString();
    this.store.create({
      tokenHash: hashToken(token),
      familyId,
      userId,
      createdAt: new Date(now).toISOString(),
      expiresAt,
      sessionId
    });
    return { token, expiresAt };
  }

  rotate(token) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new RefreshTokenError();
    }
    const now = this.clock();
    const nextToken = randomBytes(32).toString("base64url");
    const result = this.store.rotate({
      currentHash: hashToken(token),
      nextHash: hashToken(nextToken),
      now: new Date(now).toISOString(),
      nextExpiresAt: new Date(now + this.ttlMs).toISOString()
    });
    if (result.status !== "rotated") {
      throw new RefreshTokenError(
        "The refresh token is invalid, expired, or has already been used.",
        result.status === "replay" ? "REFRESH_TOKEN_REPLAY_DETECTED" : "INVALID_REFRESH_TOKEN",
        result.status === "replay" ? { userId: result.userId, familyId: result.familyId } : {}
      );
    }
    return {
      token: nextToken,
      expiresAt: new Date(now + this.ttlMs).toISOString(),
      userId: result.userId,
      sessionId: result.sessionId
    };
  }

  revoke(token) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    return this.store.revokeToken(hashToken(token), new Date(this.clock()).toISOString());
  }

  bindToSession(token, userId, sessionId) {
    validateUserId(userId);
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new TypeError("A valid refresh token is required.");
    }
    if (typeof this.store.bindTokenToSession !== "function") {
      throw new TypeError("Refresh-token session binding is unavailable.");
    }
    return this.store.bindTokenToSession(hashToken(token), userId, sessionId);
  }

  revokeForSession(userId, sessionId) {
    validateUserId(userId);
    if (typeof this.store.revokeForSession !== "function") {
      throw new TypeError("Session-bound refresh-token revocation is unavailable.");
    }
    return this.store.revokeForSession(userId, sessionId, new Date(this.clock()).toISOString());
  }

  revokeAllForUser(userId) {
    validateUserId(userId);
    return this.store.revokeAllForUser(userId, new Date(this.clock()).toISOString());
  }
}
