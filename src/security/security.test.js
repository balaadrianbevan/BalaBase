
/*
 * BALABASE SECURITY ENGINE TESTS
 * Module: Authentication and Session Testing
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

import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken
} from "./authentication.js";

import {
  BalaBaseSessionManager
} from "./session-manager.js";

import {
  SQLiteSessionStore
} from "./sqlite-session-store.js";

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

async function runTests() {
  const temporaryDirectory = mkdtempSync(
    path.join(tmpdir(), "balabase-security-")
  );

  let store;

  try {
    const password = "BalaBase-Test-Password-2026!";

    let passwordHash;

    await test("Hash a password", async () => {
      passwordHash = await hashPassword(password);

      assert.equal(typeof passwordHash, "string");
      assert.ok(passwordHash.includes("$"));
      assert.notEqual(passwordHash, password);
    });

    await test("Verify the correct password", async () => {
      assert.equal(
        await verifyPassword(password, passwordHash),
        true
      );
    });

    await test("Reject an incorrect password", async () => {
      assert.equal(
        await verifyPassword("Wrong-Password-2026!", passwordHash),
        false
      );
    });

    await test("Generate secure session tokens", async () => {
      const first = generateSessionToken();
      const second = generateSessionToken();

      assert.equal(typeof first, "string");
      assert.notEqual(first, second);
      assert.notEqual(hashSessionToken(first), first);
    });

    await test("Reject weak passwords", async () => {
      await assert.rejects(
        () => hashPassword("short"),
        /Password must contain/
      );
    });

    store = new SQLiteSessionStore(
      path.join(temporaryDirectory, "sessions.sqlite")
    );

    const manager = new BalaBaseSessionManager(store);

    let sessionToken;

    await test("Check SQLite connection", async () => {
      assert.equal(await store.checkConnection(), true);
    });

    await test("Create a user session", async () => {
      const session = await manager.createSession("test-user-001");

      sessionToken = session.token;

      assert.equal(typeof sessionToken, "string");
      assert.ok(session.expiresAt);
    });

    await test("Validate an active session", async () => {
      const session = await manager.validateSession(sessionToken);

      assert.ok(session);
      assert.equal(session.userId, "test-user-001");
    });

    await test("Reject an invalid session token", async () => {
      const session = await manager.validateSession(
        "invalid-session-token"
      );

      assert.equal(session, null);
    });

    await test("Revoke a session during logout", async () => {
      const revoked = await manager.revokeSession(sessionToken);

      assert.equal(revoked, true);

      const session = await manager.validateSession(sessionToken);

      assert.equal(session, null);
    });

    await test("Revoke all sessions for a user", async () => {
      const first = await manager.createSession("test-user-002");
      const second = await manager.createSession("test-user-002");

      await manager.revokeAllSessions("test-user-002");

      assert.equal(
        await manager.validateSession(first.token),
        null
      );

      assert.equal(
        await manager.validateSession(second.token),
        null
      );
    });

  } finally {
    if (store) {
      store.close();
    }

    rmSync(temporaryDirectory, {
      recursive: true,
      force: true
    });
  }

  console.log("\n================================");
  console.log("BALABASE SECURITY TEST RESULTS");
  console.log("================================");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log("================================");

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL SECURITY TESTS PASSED");
  }
}

runTests().catch(error => {
  console.error("Security test execution failed:", error);
  process.exitCode = 1;
});
