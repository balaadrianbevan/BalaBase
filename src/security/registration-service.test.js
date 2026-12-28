
/*
 * BALABASE REGISTRATION SERVICE TESTS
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
  SQLiteUserStore
} from "./sqlite-user-store.js";

import {
  BalaBaseRegistrationService,
  RegistrationError
} from "./registration-service.js";

import {
  verifyPassword
} from "./authentication.js";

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
    path.join(tmpdir(), "balabase-registration-tests-")
  );

  const store = new SQLiteUserStore(
    path.join(directory, "users.sqlite")
  );

  try {
    const registration =
      new BalaBaseRegistrationService(store);

    const password = "BalaBase-Strong-Password-2026!";

    let registeredUser;

    await test("Reject missing user store", () => {
      assert.throws(
        () => new BalaBaseRegistrationService(null),
        error => error.code === "INVALID_USER_STORE"
      );
    });

    await test("Register a new user", async () => {
      const result = await registration.register({
        email: "student@example.com",
        password
      });

      assert.equal(result.success, true);
      assert.equal(
        result.message,
        "BalaBase account created successfully."
      );

      registeredUser = result.user;

      assert.ok(registeredUser.id);
      assert.equal(
        registeredUser.email,
        "student@example.com"
      );
      assert.equal(registeredUser.status, "active");
    });

    await test("Support asynchronous user-store reads and writes", async () => {
      const asyncStore = {
        getUserByEmail: async email => store.getUserByEmail(email),
        createUser: async values => store.createUser(values)
      };
      const asyncRegistration = new BalaBaseRegistrationService(asyncStore);
      const result = await asyncRegistration.register({
        email: "async-registration@example.com",
        password
      });
      assert.equal(result.success, true);
      assert.equal(result.user.email, "async-registration@example.com");
    });

    await test("Store a hashed password", async () => {
      const credentials = store.getCredentialByEmail(
        "student@example.com"
      );

      assert.ok(credentials.password_hash);
      assert.notEqual(credentials.password_hash, password);

      assert.equal(
        await verifyPassword(
          password,
          credentials.password_hash
        ),
        true
      );
    });

    await test("Do not return password hash", () => {
      assert.equal(
        Object.hasOwn(registeredUser, "passwordHash"),
        false
      );
    });

    await test("Normalize email address", () => {
      const user = store.getUserByEmail(
        " STUDENT@EXAMPLE.COM "
      );

      assert.equal(user.id, registeredUser.id);
    });

    await test("Reject duplicate registration", async () => {
      await assert.rejects(
        registration.register({
          email: "STUDENT@example.com",
          password
        }),
        error =>
          error instanceof RegistrationError &&
          error.code === "EMAIL_ALREADY_EXISTS"
      );
    });

    await test("Reject invalid email", async () => {
      await assert.rejects(
        registration.register({
          email: "invalid-email",
          password
        }),
        error => error.code === "INVALID_EMAIL"
      );
    });

    await test("Reject short password", async () => {
      await assert.rejects(
        registration.register({
          email: "another@example.com",
          password: "short"
        }),
        error => error.code === "INVALID_PASSWORD"
      );
    });

    await test("Reject missing password", async () => {
      await assert.rejects(
        registration.register({
          email: "another@example.com"
        }),
        error => error.code === "INVALID_PASSWORD"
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
