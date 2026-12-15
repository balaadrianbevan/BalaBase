
/*
 * BALABASE PASSWORD RESET TESTS
 * Module: Password Reset Security Tests
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

import {
  BalaBasePasswordResetManager,
  PasswordResetError
} from "./password-reset-manager.js";

import {
  SQLitePasswordResetStore
} from "./password-reset-store.js";

const directory = mkdtempSync(
  path.join(tmpdir(), "balabase-reset-test-")
);

const databasePath = path.join(
  directory,
  "password-resets.sqlite"
);

const store = new SQLitePasswordResetStore(databasePath);
const manager = new BalaBasePasswordResetManager(store);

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

try {
  await test("Connect to password reset database", async () => {
    assert.equal(store.checkConnection(), true);
  });

  await test("Create a secure reset token", async () => {
    const result = await manager.createResetToken("user-001");

    assert.equal(typeof result.token, "string");
    assert.ok(result.token.length >= 40);
    assert.ok(result.expiresAt > Date.now());
  });

  await test("Store only the token hash", async () => {
    const result = await manager.createResetToken("user-002");

    const tokenHash = createHash("sha256")
      .update(result.token, "utf8")
      .digest("hex");

    const stored = store.findStatement.get(tokenHash);

    assert.ok(stored);
    assert.equal(stored.user_id, "user-002");
    assert.equal(stored.token_hash, tokenHash);
    assert.notEqual(stored.token_hash, result.token);
  });

  await test("Consume a valid token once", async () => {
    const result = await manager.createResetToken("user-003");

    const consumed = await manager.consumeResetToken(
      result.token
    );

    assert.equal(consumed.userId, "user-003");
  });

  await test("Reject reuse of a consumed token", async () => {
    const result = await manager.createResetToken("user-004");

    await manager.consumeResetToken(result.token);

    await assert.rejects(
      () => manager.consumeResetToken(result.token),
      PasswordResetError
    );
  });

  await test("Reject an expired token", async () => {
    const tokenHash = createHash("sha256")
      .update("expired-test-token", "utf8")
      .digest("hex");

    store.create({
      tokenHash,
      userId: "user-005",
      createdAt: Date.now() - 20000,
      expiresAt: Date.now() - 10000
    });

    const result = store.consume(
      tokenHash,
      Date.now()
    );

    assert.equal(result, null);
  });

  await test("Invalidate previous tokens for a user", async () => {
    const first = await manager.createResetToken("user-006");
    const second = await manager.createResetToken("user-006");

    await assert.rejects(
      () => manager.consumeResetToken(first.token),
      PasswordResetError
    );

    const consumed = await manager.consumeResetToken(
      second.token
    );

    assert.equal(consumed.userId, "user-006");
  });

  await test("Reject malformed reset tokens", async () => {
    await assert.rejects(
      () => manager.consumeResetToken("invalid"),
      PasswordResetError
    );
  });

  await test("Reject invalid user IDs", async () => {
    await assert.rejects(
      () => manager.createResetToken(""),
      PasswordResetError
    );
  });

  await test("Delete all reset tokens for a user", async () => {
    const result = await manager.createResetToken("user-007");

    await manager.invalidateUserTokens("user-007");

    await assert.rejects(
      () => manager.consumeResetToken(result.token),
      PasswordResetError
    );
  });

  await test("Clean up expired reset records", async () => {
    const tokenHash = createHash("sha256")
      .update("cleanup-test-token", "utf8")
      .digest("hex");

    store.create({
      tokenHash,
      userId: "user-008",
      createdAt: Date.now() - 20000,
      expiresAt: Date.now() - 10000
    });

    const result = store.deleteExpired(Date.now());

    assert.ok(result.deleted >= 1);
  });

} finally {
  store.close();

  rmSync(directory, {
    recursive: true,
    force: true
  });
}

console.log("\nPASSWORD RESET TEST SUMMARY");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("All password reset tests passed.");
}
