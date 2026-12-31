
/*
 * BALABASE LOGIN SERVICE TESTS
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { SQLiteUserStore } from "./sqlite-user-store.js";
import { BalaBaseLoginService, LoginError } from "./login-service.js";
import { BalaBaseRegistrationService } from "./registration-service.js";
import { BalaBaseSessionManager } from "./session-manager.js";
import { SQLiteSessionStore } from "./sqlite-session-store.js";

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

async function runTests() {
  const directory = mkdtempSync(
    path.join(tmpdir(), "balabase-login-tests-")
  );

  const userStore = new SQLiteUserStore(
    path.join(directory, "users.sqlite")
  );

  const sessionStore = new SQLiteSessionStore(
    path.join(directory, "sessions.sqlite")
  );

  const sessionManager = new BalaBaseSessionManager(
    sessionStore
  );

  const registration = new BalaBaseRegistrationService(
    userStore
  );

  const login = new BalaBaseLoginService(
    userStore,
    sessionManager
  );

  const password = "BalaBase-Login-Password-2026!";

  try {
    let user;

    await test("Register test account", async () => {
      const result = await registration.register({
        email: "login@example.com",
        password
      });

      user = result.user;
      assert.ok(user.id);
    });

    await test("Reject unverified email when policy is enabled", async () => {
      const strictLogin = new BalaBaseLoginService(
        userStore,
        sessionManager,
        { requireVerifiedEmail: true }
      );

      await registration.register({
        email: "unverified-login@example.com",
        password
      });

      await assert.rejects(
        strictLogin.login({
          email: "unverified-login@example.com",
          password
        }),
        error =>
          error instanceof LoginError &&
          error.code === "INVALID_CREDENTIALS"
      );
    });

    await test("Allow login after email verification when policy is enabled", async () => {
      const strictLogin = new BalaBaseLoginService(
        userStore,
        sessionManager,
        { requireVerifiedEmail: true }
      );

      const account = userStore.getUserByEmail(
        "unverified-login@example.com"
      );

      userStore.verifyEmail(account.id);

      const result = await strictLogin.login({
        email: "unverified-login@example.com",
        password
      });

      assert.equal(result.success, true);
      assert.equal(result.user.id, account.id);
    });

    await test("Sensitive authentication settings require password reauthentication", async () => {
      assert.equal(await login.verifyPrimaryAuthentication({ userId: user.id, password }), true);
      await assert.rejects(
        login.verifyPrimaryAuthentication({ userId: user.id, password: "Incorrect-Password-2026!" }),
        error => error instanceof LoginError && error.code === "INVALID_CREDENTIALS"
      );
    });

    await test("Successful login creates a session", async () => {
      const result = await login.login({
        email: "login@example.com",
        password
      });

      assert.equal(result.success, true);
      assert.equal(result.user.id, user.id);
      assert.ok(result.session.token);
      assert.ok(result.session.expiresAt);
      const remainingMs = Date.parse(result.session.expiresAt) - Date.now();
      assert.ok(remainingMs > 14 * 60 * 1000 && remainingMs <= 15 * 60 * 1000);
    });

    await test("MFA-enabled accounts require a valid second factor before session creation", async () => {
      const mfaService = {
        store: { get() { return { enabled: true }; } },
        verifySecondFactor(_userId, code) { return code === "654321"; }
      };
      const mfaLogin = new BalaBaseLoginService(userStore, sessionManager, { mfaService });
      await assert.rejects(
        mfaLogin.login({ email: "login@example.com", password }),
        error => error instanceof LoginError &&
          error.code === "MFA_REQUIRED" &&
          error.userId === user.id
      );
      const result = await mfaLogin.login({
        email: "login@example.com",
        password,
        mfaCode: "654321"
      });
      assert.equal(result.success, true);
    });

    await test("Session device metadata is persisted and listed", async () => {
      const result = await login.login({
        email: "login@example.com",
        password,
        sessionMetadata: { deviceName: "Test Android", userAgent: "BalaBase test agent" }
      });
      const sessions = await sessionManager.listSessionsForUser(user.id);
      const matching = sessions.find(session => session.sessionId === result.session.sessionId);
      assert.equal(matching.deviceName, "Test Android");
      assert.equal(matching.userAgent, "BalaBase test agent");
      assert.ok(Number.isFinite(Date.parse(matching.lastSeenAt)));
    });

    await test("Session token validates", async () => {
      const result = await login.login({
        email: "login@example.com",
        password
      });

      const session = await sessionManager.validateSession(
        result.session.token
      );

      assert.equal(session.userId, user.id);
    });

    await test("Sign in with a phone-only account", async () => {
      const account = await registration.register({ phoneNumber: "+256700555111", password });
      const result = await login.login({ identifier: "+256 700 555 111", password });
      assert.equal(result.success, true);
      assert.equal(result.user.id, account.user.id);
      assert.equal(result.user.phoneNumber, "+256700555111");
      assert.equal(result.user.email, null);
    });
    await test("Reject local phone login without country code", async () => {
      await assert.rejects(login.login({ identifier: "0700555111", password }), error => error instanceof LoginError && error.code === "INVALID_CREDENTIALS");
    });
    await test("Reject incorrect password", async () => {
      await assert.rejects(
        login.login({
          email: "login@example.com",
          password: "Wrong-BalaBase-Password-2026!"
        }),
        error =>
          error instanceof LoginError &&
          error.code === "INVALID_CREDENTIALS"
      );
    });

    await test("Reject unknown email", async () => {
      await assert.rejects(
        login.login({
          email: "unknown@example.com",
          password
        }),
        error => error.code === "INVALID_CREDENTIALS"
      );
    });

    await test("Reject disabled account", async () => {
      userStore.updateStatus(user.id, "disabled");

      await assert.rejects(
        login.login({
          email: "login@example.com",
          password
        }),
        error => error.code === "INVALID_CREDENTIALS"
      );

      userStore.updateStatus(user.id, "active");
    });

    await test("Reject invalid email", async () => {
      await assert.rejects(
        login.login({
          email: "invalid-email",
          password
        }),
        error => error.code === "INVALID_CREDENTIALS"
      );
    });

    await test("Reject short password", async () => {
      await assert.rejects(
        login.login({
          email: "login@example.com",
          password: "short"
        }),
        error => error.code === "INVALID_CREDENTIALS"
      );
    });

  } finally {
    sessionStore.close();
    userStore.close();

    rmSync(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\n------------------------------");
  console.log(`PASSED: ${passed}`);
  console.log(`FAILED: ${failed}`);
  console.log("------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  }
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
