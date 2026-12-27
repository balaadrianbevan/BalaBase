
/*
 * BALABASE SECURITY CONTEXT TESTS
 * Module: Trusted Identity Verification
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  BalaBaseSecurityContext,
  SecurityContextError,
  getTrustedUserId,
  isTrustedSecurityContext
} from "./security-context.js";

function createSessionManager(session = {
  userId: "user-123",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(
    Date.now() + 60_000
  ).toISOString()
}) {
  return {
    async validateSession(token) {
      if (token !== "a".repeat(64)) {
        return null;
      }

      return session;
    }
  };
}

const VALID_TOKEN = "a".repeat(64);

test("requires a valid session manager", () => {
  assert.throws(
    () => new BalaBaseSecurityContext(),
    TypeError
  );
});

test("rejects a session manager without validation", () => {
  assert.throws(
    () => new BalaBaseSecurityContext({}),
    TypeError
  );
});

test("creates a trusted context from a valid session", async () => {
  const security = new BalaBaseSecurityContext(
    createSessionManager()
  );

  const context =
    await security.authenticateSession(VALID_TOKEN);

  assert.equal(isTrustedSecurityContext(context), true);
  assert.equal(getTrustedUserId(context), "user-123");
});

test("rejects an invalid session token", async () => {
  const security = new BalaBaseSecurityContext(
    createSessionManager()
  );

  await assert.rejects(
    () => security.authenticateSession("invalid"),
    error =>
      error instanceof SecurityContextError &&
      error.code === "INVALID_SESSION_TOKEN"
  );
});

test("rejects an unknown session", async () => {
  const security = new BalaBaseSecurityContext(
    createSessionManager()
  );

  await assert.rejects(
    () => security.authenticateSession("b".repeat(64)),
    error =>
      error instanceof SecurityContextError &&
      error.code === "INVALID_SESSION"
  );
});

test("rejects expired sessions", async () => {
  const expiredSession = {
    userId: "user-123",
    createdAt: new Date(
      Date.now() - 120_000
    ).toISOString(),
    expiresAt: new Date(
      Date.now() - 60_000
    ).toISOString()
  };

  const security = new BalaBaseSecurityContext(
    createSessionManager(expiredSession)
  );

  await assert.rejects(
    () => security.authenticateSession(VALID_TOKEN),
    error =>
      error instanceof SecurityContextError &&
      error.code === "SESSION_EXPIRED"
  );
});

test("rejects sessions without a valid user ID", async () => {
  const security = new BalaBaseSecurityContext(
    createSessionManager({
      userId: "",
      expiresAt: new Date(
        Date.now() + 60_000
      ).toISOString()
    })
  );

  await assert.rejects(
    () => security.authenticateSession(VALID_TOKEN),
    error =>
      error instanceof SecurityContextError &&
      error.code === "INVALID_SESSION_IDENTITY"
  );
});

test("rejects forged identity objects", () => {
  const forgedIdentity = Object.freeze({
    userId: "administrator",
    verified: true
  });

  assert.equal(
    isTrustedSecurityContext(forgedIdentity),
    false
  );

  assert.equal(
    getTrustedUserId(forgedIdentity),
    null
  );
});

test("rejects copied security context properties", async () => {
  const security = new BalaBaseSecurityContext(
    createSessionManager()
  );

  const genuineContext =
    await security.authenticateSession(VALID_TOKEN);

  const copiedContext = {
    ...genuineContext,
    userId: "administrator",
    verified: true
  };

  assert.equal(
    isTrustedSecurityContext(copiedContext),
    false
  );
});

test("does not expose identity fields on the context", async () => {
  const security = new BalaBaseSecurityContext(
    createSessionManager()
  );

  const context =
    await security.authenticateSession(VALID_TOKEN);

  assert.equal(
    Object.keys(context).length,
    0
  );

  assert.equal(
    Object.isFrozen(context),
    true
  );
});

test("rejects invalid session verification results", async () => {
  const security = new BalaBaseSecurityContext({
    async validateSession() {
      return {
        userId: "user-123",
        expiresAt: "not-a-date"
      };
    }
  });

  await assert.rejects(
    () => security.authenticateSession(VALID_TOKEN),
    error =>
      error instanceof SecurityContextError &&
      error.code === "SESSION_EXPIRED"
  );
});

test("fails closed when session verification throws", async () => {
  const security = new BalaBaseSecurityContext({
    async validateSession() {
      throw new Error("Internal database failure");
    }
  });

  await assert.rejects(
    () => security.authenticateSession(VALID_TOKEN),
    error =>
      error instanceof SecurityContextError &&
      error.code === "SESSION_VERIFICATION_FAILED"
  );
});

test("rejects null and primitive contexts", () => {
  assert.equal(getTrustedUserId(null), null);
  assert.equal(getTrustedUserId("user-123"), null);
  assert.equal(isTrustedSecurityContext(null), false);
});

console.log("BALABASE SECURITY CONTEXT TESTS REGISTERED");
