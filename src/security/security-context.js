
/*
 * BALABASE TRUSTED SECURITY CONTEXT
 * Module: Verified Session Identity and Opaque Security Contexts
 * Version: 1.1.1
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 *
 * SECURITY:
 * - Session validation is required before identity is trusted.
 * - Session manager references remain private.
 * - Trusted contexts are opaque objects tracked using WeakMaps.
 * - Fabricated and copied contexts are rejected.
 * - Expired sessions and contexts are rejected.
 * - No client-supplied roles or permissions are trusted.
 */

const trustedContexts = new WeakMap();
const privateSessionManagers = new WeakMap();

const INVALID_SESSION_CODES = new Set([
  "INVALID_SESSION_TOKEN",
  "INVALID_SESSION",
  "SESSION_EXPIRED",
  "INVALID_SESSION_IDENTITY"
]);

export class SecurityContextError extends Error {
  constructor(
    message,
    code = "SECURITY_CONTEXT_ERROR",
    status = 401
  ) {
    super(message);

    this.name = "SecurityContextError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Parse a session expiry timestamp.
 */
function parseExpiry(value) {
  let expiry;

  if (typeof value === "number") {
    expiry = value;
  } else if (
    typeof value === "string" &&
    value.trim()
  ) {
    expiry = Date.parse(value);
  } else {
    return null;
  }

  if (
    !Number.isFinite(expiry) ||
    expiry < 100000000000
  ) {
    return null;
  }

  return expiry;
}

/**
 * BalaBase Trusted Security Context.
 */
export class BalaBaseSecurityContext {
  constructor(sessionManager) {
    if (
      !sessionManager ||
      typeof sessionManager.validateSession !== "function"
    ) {
      throw new TypeError(
        "A trusted session validation service is required."
      );
    }

    privateSessionManagers.set(
      this,
      sessionManager
    );

    Object.freeze(this);
  }

  /**
   * Validate a session and create an opaque context.
   */
  async authenticateSession(token) {
    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 256
    ) {
      throw new SecurityContextError(
        "Invalid session token.",
        "INVALID_SESSION_TOKEN",
        401
      );
    }

    const sessionManager =
      privateSessionManagers.get(this);

    if (!sessionManager) {
      throw new SecurityContextError(
        "Security context is unavailable.",
        "SECURITY_CONTEXT_UNAVAILABLE",
        503
      );
    }

    let session;

    try {
      session =
        await sessionManager.validateSession(token);

    } catch (error) {
      if (
        error &&
        INVALID_SESSION_CODES.has(error.code)
      ) {
        throw new SecurityContextError(
          "Invalid or expired session.",
          error.code,
          401
        );
      }

      throw new SecurityContextError(
        "Session verification failed.",
        "SESSION_VERIFICATION_FAILED",
        503
      );
    }

    if (
      !session ||
      typeof session !== "object" ||
      Array.isArray(session)
    ) {
      throw new SecurityContextError(
        "Invalid or expired session.",
        "INVALID_SESSION",
        401
      );
    }

    if (
      typeof session.userId !== "string" ||
      !session.userId.trim() ||
      session.userId.length > 128
    ) {
      throw new SecurityContextError(
        "Session identity is invalid.",
        "INVALID_SESSION_IDENTITY",
        401
      );
    }

    const userId = session.userId.trim();

    const expiresAt = parseExpiry(
      session.expiresAt
    );

    if (expiresAt === null) {
      throw new SecurityContextError(
        "Session expiry is invalid.",
        "SESSION_EXPIRED",
        401
      );
    }

    if (expiresAt <= Date.now()) {
      throw new SecurityContextError(
        "Session has expired.",
        "SESSION_EXPIRED",
        401
      );
    }

    // Identity is stored privately, not on the object.
    const context = Object.freeze(
      Object.create(null)
    );

    trustedContexts.set(context, {
      userId,
      expiresAt,
      issuedAt: Date.now()
    });

    return context;
  }
}

/**
 * Retrieve a user ID from a genuine trusted context.
 *
 * Returns null for invalid or expired contexts.
 * Callers performing authorization MUST deny access
 * whenever this function returns null.
 */
export function getTrustedUserId(context) {
  if (
    !context ||
    typeof context !== "object" ||
    Array.isArray(context)
  ) {
    return null;
  }

  const record = trustedContexts.get(context);

  if (!record) {
    return null;
  }

  if (
    !Number.isFinite(record.expiresAt) ||
    record.expiresAt <= Date.now()
  ) {
    trustedContexts.delete(context);
    return null;
  }

  return record.userId;
}

/**
 * Check whether a context is genuine and unexpired.
 */
export function isTrustedSecurityContext(context) {
  if (
    !context ||
    typeof context !== "object" ||
    Array.isArray(context)
  ) {
    return false;
  }

  const record = trustedContexts.get(context);

  if (!record) {
    return false;
  }

  if (
    !Number.isFinite(record.expiresAt) ||
    record.expiresAt <= Date.now()
  ) {
    trustedContexts.delete(context);
    return false;
  }

  return true;
}
