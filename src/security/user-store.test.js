
/*
 * BALABASE USER STORE TESTS
 * Module: Independent Account Storage Tests
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  SQLiteUserStore,
  UserStoreError
} from "./sqlite-user-store.js";

import { hashPassword } from "./authentication.js";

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
    path.join(tmpdir(), "balabase-user-tests-")
  );

  const store = new SQLiteUserStore(
    path.join(directory, "users.sqlite")
  );

  try {
    const passwordHash = await hashPassword(
      "BalaBase-Test-Password-2026!"
    );

    await test("Migrate an existing email-only account without changing its identity or password hash", () => {
      const legacyPath = path.join(directory, "legacy-users.sqlite");
      const legacyDb = new DatabaseSync(legacyPath);
      legacyDb.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY, email TEXT NOT NULL, normalized_email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
          email_verified_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        );
      `);
      legacyDb.prepare("INSERT INTO users(id,email,normalized_email,password_hash,status,email_verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
        .run("legacy-account-id", "legacy@example.com", "legacy@example.com", passwordHash, "active", null, 123, 456);
      legacyDb.close();
      const migrated = new SQLiteUserStore(legacyPath);
      try {
        const account = migrated.getUserByEmail("LEGACY@example.com");
        assert.equal(account.id, "legacy-account-id");
        assert.equal(account.createdAt, 123);
        assert.equal(account.updatedAt, 456);
        assert.equal(migrated.getCredentialByEmail("legacy@example.com").password_hash, passwordHash);
        const phoneAccount = migrated.createUser({ phoneNumber: "+256701234567", passwordHash });
        assert.equal(phoneAccount.email, null);
        assert.equal(phoneAccount.phoneNumber, "+256701234567");
      } finally {
        migrated.close();
      }
    });

    let createdUser;

    await test("Database connection", () => {
      assert.equal(store.checkConnection(), true);
    });

    await test("Create a user account", () => {
      createdUser = store.createUser({
        email: "Bala@Test.com",
        passwordHash
      });

      assert.ok(createdUser.id);
      assert.equal(createdUser.email, "Bala@Test.com");
      assert.equal(createdUser.status, "active");
    });

    await test("Normalize email during lookup", () => {
      const user = store.getUserByEmail(" bala@test.com ");

      assert.equal(user.id, createdUser.id);
    });

    await test("Do not expose password hash publicly", () => {
      const user = store.getUserById(createdUser.id);

      assert.equal(
        Object.hasOwn(user, "passwordHash"),
        false
      );
    });

    await test("Retrieve private credential record", () => {
      const credential = store.getCredentialByEmail(
        "bala@test.com"
      );

      assert.equal(credential.id, createdUser.id);
      assert.equal(credential.password_hash, passwordHash);
    });

    await test("Reject duplicate email addresses", () => {
      assert.throws(
        () => store.createUser({
          email: "bala@test.com",
          passwordHash
        }),
        error =>
          error instanceof UserStoreError &&
          error.code === "EMAIL_ALREADY_EXISTS"
      );
    });

    await test("Reject invalid email addresses", () => {
      assert.throws(
        () => store.createUser({
          email: "not-an-email",
          passwordHash
        }),
        error => error.code === "INVALID_EMAIL"
      );
    });

    await test("Reject invalid password hashes", () => {
      assert.throws(
        () => store.createUser({
          email: "another@example.com",
          passwordHash: "plain-text-password"
        }),
        error => error.code === "INVALID_PASSWORD_HASH"
      );
    });

    await test("Update account password hash", async () => {
      const newHash = await hashPassword(
        "Another-BalaBase-Password-2026!"
      );

      store.updatePasswordHash(createdUser.id, newHash);

      const credential = store.getCredentialByEmail(
        "bala@test.com"
      );

      assert.equal(credential.password_hash, newHash);
    });

    await test("Verify an email address once and preserve its original verification timestamp", () => {
      const user = store.verifyEmail(createdUser.id);
      const originalTimestamp = user.emailVerifiedAt;
      const repeated = store.verifyEmail(createdUser.id);

      assert.equal(user.emailVerified, true);
      assert.ok(originalTimestamp);
      assert.equal(repeated.emailVerifiedAt, originalTimestamp);
    });

    await test("Do not verify an inactive account", () => {
      const inactive = store.createUser({
        email: "inactive@example.com",
        passwordHash
      });
      store.updateStatus(inactive.id, "disabled");

      assert.throws(
        () => store.verifyEmail(inactive.id),
        error => error instanceof UserStoreError && error.code === "USER_NOT_ACTIVE"
      );
    });

    await test("Disable an account", () => {
      const user = store.updateStatus(
        createdUser.id,
        "disabled"
      );

      assert.equal(user.status, "disabled");
    });

    await test("Reject an invalid account status", () => {
      assert.throws(
        () => store.updateStatus(
          createdUser.id,
          "unknown"
        ),
        error => error.code === "INVALID_STATUS"
      );
    });

    await test("Delete a user account", () => {
      assert.equal(store.deleteUser(createdUser.id), true);
      assert.equal(store.getUserById(createdUser.id), null);
    });

    await test("Return false when deleting a missing account", () => {
      assert.equal(store.deleteUser("missing-user"), false);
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
