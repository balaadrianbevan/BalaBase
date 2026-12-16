
/*
 * BALABASE TRUSTED SECURITY CONTEXT
 * Module: Verified Identity and Request-Level Trust
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * PURPOSE:
 * Create trusted identities only from validated
 * BalaBase server-side sessions.
 *
 * SECURITY:
 * - No client-supplied user IDs are trusted.
 * - No client-supplied roles are trusted.
 * - Context objects cannot be forged by copying properties.
 * - Context objects are valid only while their session
 *   remains within its validated expiry period.
 */

const trustedContexts = new WeakMap();

export class SecurityContextError extends Error {
  constructor(
    message = "Authentication is required.",
    code = "UNAUTHENTICATED"
  ) {
    super(message);
    this.name = "SecurityContextError";
    this.code = code;
  }
}

function validateUserId(userId) {
  if (
    typeof userId !== "string" ||
    userId.trim() === "" ||
    userId.length > 128
  ) {
    throw new SecurityContextError(
      "The validated session contains an invalid identity.",
      "INVALID_SESSION_IDENTITY"
    );
  }

  return userId.trim();
}

export class BalaBaseSecurityContext {
  constructor(sessionManager) {
    if (
      !sessionManager ||
      typeof sessionManager.validateSession !== "function"
    ) {
      throw new TypeError(
        "A valid BalaBase session manager is required."
      );
    }

    this.sessionManager = sessionManager;
    Object.freeze(this);
  }

  /**
   * Authenticate a raw session token.
   *
   * The user identity is obtained exclusively from
   * the session manager's validated session record.
   */
  async authenticateSession(token) {
    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 256
    ) {
      throw new SecurityContextError(
        "A valid session token is required.",
        "INVALID_SESSION_TOKEN"
      );
    }

    let session;

    try {
      session =
        await this.sessionManager.validateSession(token);
    } catch {
      throw new SecurityContextError(
        "Session verification is unavailable.",
        "SESSION_VERIFICATION_FAILED"
      );
    }

    if (!session || typeof session !== "object") {
      throw new SecurityContextError(
        "The session is invalid or expired.",
        "INVALID_SESSION"
      );
    }

    const userId = validateUserId(session.userId);

    const expiresAt = Date.parse(session.expiresAt);

    if (
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    ) {
      throw new SecurityContextError(
        "The session has expired.",
        "SESSION_EXPIRED"
      );
    }

    /*
     * Create an object with no public identity fields.
     * Its authenticity is recorded privately in WeakMap.
     */
    const context = Object.freeze(
      Object.create(null)
    );

    trustedContexts.set(context, {
      userId,
      expiresAt,
      issuedAt: Date.now(),
      sessionManager: this.sessionManager
    });

    return context;
  }
}

/**
 * Retrieve the user ID only from a genuine,
 * unexpired security context.
 *
 * A plain object containing { userId: "..." }
 * will never pass this verification.
 */
export function getTrustedUserId(context) {
  if (
    context === null ||
    typeof context !== "object"
  ) {
    return null;
  }

  const record = trustedContexts.get(context);

  if (!record) {
    return null;
  }

  if (record.expiresAt <= Date.now()) {
    trustedContexts.delete(context);
    return null;
  }

  return record.userId;
}

/**
 * Check whether an identity is a genuine,
 * unexpired BalaBase security context.
 */
export function isTrustedSecurityContext(context) {
  return getTrustedUserId(context) !== null;
}
