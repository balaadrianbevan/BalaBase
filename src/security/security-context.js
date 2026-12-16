
/*
 * BALABASE TRUSTED SECURITY CONTEXT
 * Module: Verified Session Identity and Opaque Security Contexts
 * Version: 1.1.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 *
 * SECURITY:
 * - Session validation is required before identity is trusted.
 * - Session manager references are never publicly exposed.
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

/**
 * Security context errors.
 */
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
 * Parse a session expiry value.
 *
 * Supports ISO date strings and numeric timestamps.
 */
function parseExpiry(value) {
  let expiry;

  if (typeof value === "number") {
    expiry = value;
  } else if (typeof value === "string" && value.trim()) {
    expiry = Date.parse(value);
  } else {
    return null;
  }

  if (!Number.isFinite(expiry)) {
    return null;
  }

  // Numeric timestamps are expected in milliseconds.
  // Reject implausibly small timestamps rather than
  // accidentally treating an expired session as valid.
  if (expiry < 100000000000) {
    return null;
  }

  return expiry;
}

/**
 * BalaBase Trusted Security Context.
 *
 * The supplied session manager must be a trusted
 * server-side service. Never construct this class
 * using client-provided data.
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

    // Keep the session manager in private module state.
    // It is not exposed as a public instance property.
    privateSessionManagers.set(
      this,
      sessionManager
    );

    Object.freeze(this);
  }

  /**
   * Authenticate a session token and create an opaque
   * trusted security context.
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

      // Infrastructure and unexpected verification
      // failures must never grant access.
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
        "INVALID_SESSION_IDENTITY",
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

    // The context has no user-controlled properties.
    // Its identity exists only in the private WeakMap.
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
 * Retrieve the identity from a genuine trusted context.
 *
 * Plain user IDs, copied objects and fabricated contexts
 * cannot pass this check.
 */
export function getTrustedUserId(context) {
  if (
    !context ||
    typeof context !== "object" ||
    Array.isArray(context)
  ) {
    throw new SecurityContextError(
      "A trusted security context is required.",
      "INVALID_SECURITY_CONTEXT",
      401
    );
  }

  const record = trustedContexts.get(context);

  if (!record) {
    throw new SecurityContextError(
      "Security context is not trusted.",
      "INVALID_SECURITY_CONTEXT",
      401
    );
  }

  if (
    !Number.isFinite(record.expiresAt) ||
    record.expiresAt <= Date.now()
  ) {
    trustedContexts.delete(context);

    throw new SecurityContextError(
      "Security context has expired.",
      "SECURITY_CONTEXT_EXPIRED",
      401
    );
  }

  return record.userId;
}

/**
 * Check whether an object is a genuine, unexpired
 * trusted security context.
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
