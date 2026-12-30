
/*
 * BALABASE TRUSTED SESSION INTEGRATION TESTS
 * Module: Authentication System and Security Context
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtemp,
  rm
} from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BalaBaseAuthenticationSystem
} from "./authentication-system.js";

async function createEnvironment() {
  const directory = await mkdtemp(
    join(tmpdir(), "balabase-trusted-session-")
  );

  const system = new BalaBaseAuthenticationSystem({
    userDatabase: join(directory, "users.sqlite"),
    sessionDatabase: join(directory, "sessions.sqlite"),
    projectDatabase: join(directory, "projects.sqlite")
  });

  return {
    directory,
    system
  };
}

async function createLoggedInAccount(system) {
  const email = "trusted-session@balabase.test";
  const password = "BalaBase-Test-2026!";

  await system.registration.register({
    email,
    password
  });

  return system.login.login({
    email,
    password
  });
}

async function cleanup(environment) {
  if (!environment) return;

  try {
    environment.system.close();
  } catch {
    // Ignore already-closed resources.
  }

  await rm(environment.directory, {
    recursive: true,
    force: true
  });
}

test(
  "valid sessions pass through the trusted security context",
  async () => {
    const environment = await createEnvironment();

    try {
      const login = await createLoggedInAccount(
        environment.system
      );

      const session =
        await environment.system.sessionManager.validateSession(
          login.session.token
        );

      assert.ok(session);
      assert.equal(
        session.userId,
        login.user.id
      );
    } finally {
      await cleanup(environment);
    }
  }
);

test(
  "invalid and unknown sessions are rejected",
  async () => {
    const environment = await createEnvironment();

    try {
      const invalid =
        await environment.system.sessionManager.validateSession(
          "invalid"
        );

      const unknown =
        await environment.system.sessionManager.validateSession(
          "b".repeat(64)
        );

      assert.equal(invalid, null);
      assert.equal(unknown, null);
    } finally {
      await cleanup(environment);
    }
  }
);

test(
  "revoked sessions are rejected by trusted validation",
  async () => {
    const environment = await createEnvironment();

    try {
      const login = await createLoggedInAccount(
        environment.system
      );

      const beforeLogout =
        await environment.system.sessionManager.validateSession(
          login.session.token
        );

      assert.ok(beforeLogout);

      const logout =
        await environment.system.logout.logout(
          login.session.token
        );

      assert.equal(logout.success, true);

      const afterLogout =
        await environment.system.sessionManager.validateSession(
          login.session.token
        );

      assert.equal(afterLogout, null);
    } finally {
      await cleanup(environment);
    }
  }
);

test(
  "public session interface exposes validation only",
  async () => {
    const environment = await createEnvironment();

    try {
      const manager =
        environment.system.sessionManager;

      assert.deepEqual(
        Object.keys(manager),
        ["validateSession"]
      );

      assert.equal(
        typeof manager.createSession,
        "undefined"
      );

      assert.equal(
        typeof manager.revokeSession,
        "undefined"
      );

      assert.equal(
        Object.isFrozen(manager),
        true
      );
    } finally {
      await cleanup(environment);
    }
  }
);

test(
  "disabled accounts cannot use existing access sessions",
  async () => {
    const environment = await createEnvironment();
    try {
      const login = await createLoggedInAccount(environment.system);
      environment.system.userStore.updateStatus(login.user.id, "disabled");
      const validated = await environment.system.sessionManager.validateSession(login.session.token);
      assert.equal(validated, null);
      await assert.rejects(
        () => environment.system.securityContextAuthenticator.authenticateSession(login.session.token),
        error => error.code === "INVALID_SESSION"
      );
    } finally {
      await cleanup(environment);
    }
  }
);

test(
  "account-status storage failures fail closed for trusted sessions",
  async () => {
    const environment = await createEnvironment();
    try {
      const login = await createLoggedInAccount(environment.system);
      const original = environment.system.userStore.getUserById.bind(environment.system.userStore);
      environment.system.userStore.getUserById = () => {
        throw new Error("simulated account-store outage");
      };
      await assert.rejects(
        () => environment.system.securityContextAuthenticator.authenticateSession(login.session.token),
        error => error.code === "USER_STATUS_UNAVAILABLE" && error.status === 503
      );
      await assert.rejects(
        () => environment.system.sessionManager.validateSession(login.session.token),
        error => error.code === "USER_STATUS_UNAVAILABLE"
      );
      environment.system.userStore.getUserById = original;
    } finally {
      await cleanup(environment);
    }
  }
);

console.log(
  "\nBALABASE TRUSTED SESSION INTEGRATION TESTS"
);
