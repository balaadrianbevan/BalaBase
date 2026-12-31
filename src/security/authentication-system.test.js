
/*
 * BALABASE AUTHENTICATION SYSTEM TESTS
 * Module: Full Authentication Integration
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
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import {
  BalaBaseAuthenticationSystem
} from "./authentication-system.js";

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

async function runIntegrationTests() {
  const directory = mkdtempSync(
    path.join(tmpdir(), "balabase-auth-")
  );

  let system;

  try {
    const externalAuditAnchors = new Map();
    const securityAuditAnchorStore = {
      async appendImmutableAnchor(checkpoint) {
        if (externalAuditAnchors.has(checkpoint.sequenceNumber)) {
          throw new Error("Immutable checkpoint already exists.");
        }
        externalAuditAnchors.set(checkpoint.sequenceNumber, Object.freeze({ ...checkpoint }));
      },
      async getImmutableAnchor(sequenceNumber) {
        return externalAuditAnchors.get(sequenceNumber) || null;
      },
      async getLatestImmutableAnchor() {
        return [...externalAuditAnchors.values()].sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0] || null;
      }
    };
    const databasePaths = {
      userDatabase: path.join(directory, "users.sqlite"),
      sessionDatabase: path.join(directory, "sessions.sqlite"),
      projectDatabase: path.join(directory, "projects.sqlite"),
      refreshTokenDatabase: path.join(directory, "refresh-tokens.sqlite"),
      securityAuditDatabase: path.join(directory, "security-audit.sqlite")
    };
    system = new BalaBaseAuthenticationSystem({
      ...databasePaths,
      securityAuditAnchorStore
    });

    const connection = await system.checkConnection();

    test("Connect to independent user database", () => {
      assert.equal(connection.users, true);
    });

    test("Connect to independent session database", () => {
      assert.equal(connection.sessions, true);
    });

    test("Both authentication databases are connected", () => {
      assert.equal(connection.success, true);
    });

    test("Security audit storage is connected and append-only events are readable", () => {
      assert.equal(connection.securityAudit, true);
      system.securityAudit.record({
        eventType: "auth.login.succeeded",
        userId: "audit-integration-user",
        details: { method: "password" }
      });
      assert.equal(system.securityAudit.listForUser("audit-integration-user").length, 1);
    });

    const anchoredCheckpoint = await system.securityAuditAnchor.anchorLatest();
    const anchoredAuditVerification = await system.securityAuditAnchor.verifyAnchoredHistory();
    test("Expose opt-in external audit anchoring through the authentication system", () => {
      assert.equal(anchoredCheckpoint.anchored, true);
      assert.equal(anchoredAuditVerification.valid, true);
      assert.equal(anchoredAuditVerification.anchored, true);
    });

    const email = "integration@balabase.test";
    const password = "BalaBase-Test-2026!";

    const registration = await system.registration.register({
      email,
      password
    });

    test("Register a new BalaBase account", () => {
      assert.equal(registration.success, true);
      assert.equal(registration.user.email, email);
      assert.ok(registration.user.id);
    });

    const login = await system.login.login({
      email,
      password
    });

    test("Log in using the registered account", () => {
      assert.equal(login.success, true);
      assert.equal(login.user.email, email);
      assert.ok(login.session.token);
    });

    const activeSession =
      await system.sessionManager.validateSession(
        login.session.token
      );

    test("Validate the newly created session", () => {
      assert.ok(activeSession);
      assert.equal(
        activeSession.userId,
        registration.user.id
      );
    });

    const logout = await system.logout.logout(
      login.session.token
    );

    test("Log out and revoke the session", () => {
      assert.equal(logout.success, true);
    });

    const revokedSession =
      await system.sessionManager.validateSession(
        login.session.token
      );

    test("Reject a session after logout", () => {
      assert.equal(revokedSession, null);
    });

    const secondLogin = await system.login.login({ email, password });
    const refreshCredential = system.refreshTokens.issue(
      registration.user.id,
      secondLogin.session.sessionId
    );
    const renewed = await system.renewSessionFromRefresh(refreshCredential.token, {
      deviceName: "Integration test device"
    });
    const oldAccessSession = await system.sessionManager.validateSession(secondLogin.session.token);
    const newAccessSession = await system.sessionManager.validateSession(renewed.session.token);

    test("Refresh rotates access sessions while preserving the device session identity", () => {
      assert.equal(oldAccessSession, null);
      assert.equal(newAccessSession.userId, registration.user.id);
      assert.equal(renewed.session.sessionId, secondLogin.session.sessionId);
    });

    const revokedDeviceTokens = system.refreshTokens.revokeForSession(
      registration.user.id,
      renewed.session.sessionId
    );
    test("Device revocation invalidates refresh credentials bound to that session", () => {
      assert.equal(revokedDeviceTokens, 2);
    });

    const thirdLogin = await system.login.login({ email, password });
    const failureRefresh = system.refreshTokens.issue(
      registration.user.id,
      thirdLogin.session.sessionId
    );
    const originalDeleteBySessionId = system.sessionStore.deleteBySessionId.bind(system.sessionStore);
    system.sessionStore.deleteBySessionId = async () => {
      throw new Error("simulated session-store outage");
    };
    await assert.rejects(
      () => system.renewSessionFromRefresh(failureRefresh.token),
      /simulated session-store outage/
    );
    system.sessionStore.deleteBySessionId = originalDeleteBySessionId;
    const usableRefreshTokens = system.refreshTokenStore.db.prepare(
      "SELECT COUNT(*) AS count FROM refresh_tokens WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL"
    ).get(registration.user.id).count;

    test("Revoke the newly rotated refresh token when access-session renewal fails", () => {
      assert.equal(usableRefreshTokens, 0);
    });

    const fourthLogin = await system.login.login({ email, password });
    const lookupFailureRefresh = system.refreshTokens.issue(
      registration.user.id,
      fourthLogin.session.sessionId
    );
    const originalGetUserById = system.userStore.getUserById.bind(system.userStore);
    system.userStore.getUserById = () => {
      throw new Error("simulated user-store outage");
    };
    await assert.rejects(
      () => system.renewSessionFromRefresh(lookupFailureRefresh.token),
      /simulated user-store outage/
    );
    system.userStore.getUserById = originalGetUserById;
    const lookupFailureUsableTokens = system.refreshTokenStore.db.prepare(
      "SELECT COUNT(*) AS count FROM refresh_tokens WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL"
    ).get(registration.user.id).count;
    test("Revoke a rotated refresh token when the user-store lookup fails", () => {
      assert.equal(lookupFailureUsableTokens, 0);
    });

    const fifthLogin = await system.login.login({ email, password });
    const inactiveRefresh = system.refreshTokens.issue(
      registration.user.id,
      fifthLogin.session.sessionId
    );
    const lookupActiveUser = system.userStore.getUserById.bind(system.userStore);
    system.userStore.getUserById = () => ({
      id: registration.user.id,
      status: "disabled"
    });
    await assert.rejects(
      () => system.renewSessionFromRefresh(inactiveRefresh.token),
      error => error.code === "INVALID_REFRESH_TOKEN"
    );
    system.userStore.getUserById = lookupActiveUser;
    const inactiveSession = await system.sessionManager.validateSession(fifthLogin.session.token);
    const inactiveUsableTokens = system.refreshTokenStore.db.prepare(
      "SELECT COUNT(*) AS count FROM refresh_tokens WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL"
    ).get(registration.user.id).count;
    test("Revoke all access and refresh credentials when the account is inactive", () => {
      assert.equal(inactiveSession, null);
      assert.equal(inactiveUsableTokens, 0);
    });

    const peerSystem = new BalaBaseAuthenticationSystem(databasePaths);
    try {
      const concurrentLogin = await system.login.login({ email, password });
      const concurrentRefresh = system.refreshTokens.issue(
        registration.user.id,
        concurrentLogin.session.sessionId
      );
      const competingRenewals = await Promise.allSettled([
        system.renewSessionFromRefresh(concurrentRefresh.token),
        peerSystem.renewSessionFromRefresh(concurrentRefresh.token)
      ]);
      const replay = competingRenewals.find(result =>
        result.status === "rejected" &&
        result.reason?.code === "REFRESH_TOKEN_REPLAY_DETECTED"
      );
      test("Independent authentication instances detect refresh replay across shared SQLite stores", () => {
        assert.ok(replay);
      });
      await peerSystem.refreshTokens.revokeAllForUser(registration.user.id);
      await peerSystem.sessionAdministration.revokeAllSessionsForUser(registration.user.id);
      const remainingSessions = await system.sessionAdministration.listSessionsForUser(registration.user.id);
      const remainingRefreshTokens = system.refreshTokenStore.db.prepare(
        "SELECT COUNT(*) AS count FROM refresh_tokens WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL"
      ).get(registration.user.id).count;
      test("Cross-instance replay containment removes access sessions and refresh credentials", () => {
        assert.equal(remainingSessions.length, 0);
        assert.equal(remainingRefreshTokens, 0);
      });
    } finally {
      peerSystem.close();
    }

    const processLogin = await system.login.login({ email, password });
    const processRefresh = system.refreshTokens.issue(
      registration.user.id,
      processLogin.session.sessionId
    );
    const workerPath = fileURLToPath(
      new URL("./authentication-system-refresh-worker.js", import.meta.url)
    );
    const workerEnvironment = {
      ...process.env,
      BALABASE_AUTH_WORKER_CONFIG: JSON.stringify(databasePaths),
      BALABASE_AUTH_WORKER_TOKEN: processRefresh.token
    };
    const childWorkers = [
      fork(workerPath, [], { env: workerEnvironment, stdio: ["ignore", "ignore", "ignore", "ipc"] }),
      fork(workerPath, [], { env: workerEnvironment, stdio: ["ignore", "ignore", "ignore", "ipc"] })
    ];
    let processOutcomes;
    try {
      const readiness = await Promise.all(childWorkers.map(async child => {
        const [message] = await once(child, "message");
        if (!message.ready) throw new Error(message.error || "Refresh worker failed to initialize.");
        return true;
      }));
      assert.equal(readiness.length, 2);
      const pendingOutcomes = childWorkers.map(async child => {
        const messagePromise = once(child, "message");
        const exitPromise = once(child, "exit");
        child.send({ type: "renew" });
        const [message] = await messagePromise;
        const [exitCode] = await exitPromise;
        if (exitCode !== 0) throw new Error("Authentication refresh worker exited unexpectedly.");
        return message;
      });
      processOutcomes = await Promise.all(pendingOutcomes);
    } finally {
      for (const child of childWorkers) {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      }
    }
    test("Independent Node.js processes detect competing refresh-token reuse", () => {
      assert.equal(processOutcomes.length, 2);
      assert.equal(
        processOutcomes.some(result =>
          result.status === "rejected" &&
          result.code === "REFRESH_TOKEN_REPLAY_DETECTED"
        ),
        true
      );
    });
    await system.refreshTokens.revokeAllForUser(registration.user.id);
    await system.sessionAdministration.revokeAllSessionsForUser(registration.user.id);
    const processRaceSessions = await system.sessionAdministration.listSessionsForUser(registration.user.id);
    const processRaceRefreshTokens = system.refreshTokenStore.db.prepare(
      "SELECT COUNT(*) AS count FROM refresh_tokens WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL"
    ).get(registration.user.id).count;
    test("Cross-process replay containment leaves no active session or refresh credential", () => {
      assert.equal(processRaceSessions.length, 0);
      assert.equal(processRaceRefreshTokens, 0);
    });

    system.close();
    system = new BalaBaseAuthenticationSystem({
      userDatabase: path.join(directory, "verified-users.sqlite"),
      sessionDatabase: path.join(directory, "verified-sessions.sqlite"),
      projectDatabase: path.join(directory, "verified-projects.sqlite"),
      refreshTokenDatabase: path.join(directory, "verified-refresh-tokens.sqlite"),
      securityAuditDatabase: path.join(directory, "verified-security-audit.sqlite"),
      emailVerificationDatabase: path.join(directory, "verification.sqlite"),
      emailVerificationDelivery: {
        async sendEmailVerification() {
          return { success: true };
        }
      },
      requireVerifiedPhone: true
    });

    const phoneRegistration = await system.registration.register({
      phoneNumber: "+256700123456",
      password: "Phone-Test-Password-2026!"
    });
    test("Phone-only registration creates an unverified account", () => {
      assert.equal(phoneRegistration.user.phoneVerified, false);
      assert.equal(phoneRegistration.user.phoneNumber, "+256700123456");
    });
    await assert.rejects(
      system.login.login({
        phoneNumber: "+256700123456",
        password: "Phone-Test-Password-2026!"
      }),
      error => error.code === "INVALID_CREDENTIALS"
    );
    test("Require verified phone ownership before phone-password login when configured", () => {
      assert.equal(
        system.sessionStore.db.prepare(
          "SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?"
        ).get(phoneRegistration.user.id).count,
        0
      );
    });
    system.userStore.verifyPhoneNumber(phoneRegistration.user.id);
    const verifiedPhoneLogin = await system.login.login({
      phoneNumber: "+256700123456",
      password: "Phone-Test-Password-2026!"
    });
    test("Allow phone-password login after the phone identity is verified", () => {
      assert.equal(verifiedPhoneLogin.success, true);
      assert.equal(verifiedPhoneLogin.user.phoneNumber, "+256700123456");
    });

    const verificationHealth = await system.checkConnection();

    test("Report optional email verification storage health", () => {
      assert.equal(verificationHealth.emailVerification, true);
      assert.equal(verificationHealth.success, true);
    });

  } catch (error) {
    console.error("AUTHENTICATION INTEGRATION ERROR:");
    console.error(error);
    failed++;
  } finally {
    if (system) {
      system.close();
    }

    rmSync(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\nBALABASE AUTHENTICATION INTEGRATION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL AUTHENTICATION INTEGRATION TESTS PASSED");
  }
}

await runIntegrationTests();
