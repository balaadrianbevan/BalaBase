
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

import {
  generateSessionToken,
  hashSessionToken
} from "./authentication.js";

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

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
  async createSession(userId) {
    validateUserId(userId);

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);

    const now = Date.now();

    const session = {
      userId,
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

    if (!Number.isFinite(expiry) || expiry <= Date.now()) {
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
}

export const SESSION_CONFIG = Object.freeze({
  durationMilliseconds: SESSION_DURATION_MS,
  durationDays: 7,
  tokenStorage: "SHA-256 hash only"
});
