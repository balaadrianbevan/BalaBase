
/*
 * BALABASE INDEPENDENT SESSION MANAGER
 * Module: Session Creation, Validation and Revocation
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js
 * Storage: Pluggable private session storage
 *
 * Raw session tokens must never be stored in the database.
 */

import { randomUUID } from "node:crypto";

import {
  generateSessionToken,
  hashSessionToken
} from "./authentication.js";

const SESSION_DURATION_MS = 15 * 60 * 1000;

function validateUserId(userId) {
  if (
    typeof userId !== "string" ||
    userId.trim().length === 0
  ) {
    throw new TypeError("A valid user ID is required.");
  }
}

function validateSessionStore(store) {
  const requiredMethods = [
    "create",
    "get",
    "delete",
    "deleteAllForUser"
  ];

  for (const method of requiredMethods) {
    if (typeof store?.[method] !== "function") {
      throw new TypeError(
        `Session storage must implement ${method}().`
      );
    }
  }
}

export class BalaBaseSessionManager {
  constructor(sessionStore) {
    validateSessionStore(sessionStore);

    this.sessionStore = sessionStore;
  }

  /**
   * Create a new session for an authenticated user.
   */
  async createSession(userId, metadata = {}) {
    validateUserId(userId);

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);

    const now = Date.now();

    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new TypeError("Session metadata must be an object.");
    }
    const sessionId = metadata.sessionId === undefined ? randomUUID() : metadata.sessionId;
    if (typeof sessionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      throw new TypeError("A valid session ID is required.");
    }
    const session = {
      userId,
      sessionId,
      deviceName: typeof metadata.deviceName === "string" ? metadata.deviceName.trim().slice(0, 80) : null,
      userAgent: typeof metadata.userAgent === "string" ? metadata.userAgent.slice(0, 512) : null,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(
        now + SESSION_DURATION_MS
      ).toISOString(),
      revoked: false
    };

    await this.sessionStore.create(tokenHash, session);

    // The raw token is returned only once.
    return {
      token,
      sessionId: session.sessionId,
      expiresAt: session.expiresAt
    };
  }

  /**
   * Validate a session token.
   */
  async validateSession(token) {
    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 256
    ) {
      return null;
    }

    const tokenHash = hashSessionToken(token);

    const session = await this.sessionStore.get(tokenHash);

    if (!session) {
      return null;
    }

    if (session.revoked === true) {
      return null;
    }

    const expiry = Date.parse(session.expiresAt);
    const createdAt = Date.parse(session.createdAt);
    const now = Date.now();
    const effectiveExpiry = Number.isFinite(createdAt)
      ? Math.min(expiry, createdAt + SESSION_DURATION_MS)
      : NaN;

    // Enforce the current maximum lifetime even for sessions persisted
    // by older releases with a longer expiry timestamp.
    if (!Number.isFinite(effectiveExpiry) || effectiveExpiry <= now) {
      await this.sessionStore.delete(tokenHash);
      return null;
    }

    return {
      userId: session.userId,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt
    };
  }

  /**
   * Revoke a session during logout.
   */
  async revokeSession(token) {
    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 256
    ) {
      return false;
    }

    const tokenHash = hashSessionToken(token);

    const session = await this.sessionStore.get(tokenHash);

    if (!session) {
      return false;
    }

    await this.sessionStore.delete(tokenHash);

    return true;
  }

  /**
   * Revoke all sessions belonging to a user.
   */
  async revokeAllSessions(userId) {
    validateUserId(userId);

    await this.sessionStore.deleteAllForUser(userId);

    return true;
  }

  async listSessionsForUser(userId) {
    validateUserId(userId);
    if (typeof this.sessionStore.listForUser !== "function") {
      throw new Error("Session device listing is unavailable.");
    }
    return this.sessionStore.listForUser(userId);
  }

  async revokeSessionById(userId, sessionId) {
    validateUserId(userId);
    if (typeof this.sessionStore.deleteBySessionId !== "function") {
      throw new Error("Session device revocation is unavailable.");
    }
    return this.sessionStore.deleteBySessionId(userId, sessionId);
  }
}

export const SESSION_CONFIG = Object.freeze({
  durationMilliseconds: SESSION_DURATION_MS,
  durationMinutes: 15,
  tokenStorage: "SHA-256 hash only"
});
