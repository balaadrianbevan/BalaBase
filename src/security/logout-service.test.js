
/*
 * BALABASE LOGOUT SERVICE TESTS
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

import { BalaBaseSessionManager } from "./session-manager.js";
import { SQLiteSessionStore } from "./sqlite-session-store.js";
import { BalaBaseLogoutService, LogoutError } from "./logout-service.js";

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
    path.join(tmpdir(), "balabase-logout-tests-")
  );

  const store = new SQLiteSessionStore(
    path.join(directory, "sessions.sqlite")
  );

  const manager = new BalaBaseSessionManager(store);
  const logout = new BalaBaseLogoutService(manager);

  try {
    let session;

    await test("Create a test session", async () => {
      session = await manager.createSession("test-user-001");

      assert.ok(session.token);
    });

    await test("Logout successfully", async () => {
      const result = await logout.logout(session.token);

      assert.equal(result.success, true);
      assert.equal(
        result.message,
        "You have successfully logged out."
      );
    });

    await test("Revoked session cannot be validated", async () => {
      const result = await manager.validateSession(
        session.token
      );

      assert.equal(result, null);
    });

    await test("Reject repeated logout", async () => {
      await assert.rejects(
        logout.logout(session.token),
        error =>
          error instanceof LogoutError &&
          error.code === "SESSION_NOT_FOUND"
      );
    });

    await test("Reject empty token", async () => {
      await assert.rejects(
        logout.logout(""),
        error => error.code === "INVALID_SESSION_TOKEN"
      );
    });

    await test("Reject non-string token", async () => {
      await assert.rejects(
        logout.logout(null),
        error => error.code === "INVALID_SESSION_TOKEN"
      );
    });

    await test("Reject invalid session manager", () => {
      assert.throws(
        () => new BalaBaseLogoutService(null),
        error => error.code === "INVALID_SESSION_MANAGER"
      );
    });

  } finally {
    store.close();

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
