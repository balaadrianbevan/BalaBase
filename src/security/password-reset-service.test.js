
/*
 * BALABASE PASSWORD RESET SERVICE TESTS
 * Module: Account Recovery Service Testing
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  BalaBasePasswordResetService,
  PasswordResetServiceError
} from "./password-reset-service.js";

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

function createEnvironment({
  user = {
    id: "user-001",
    email: "test@example.com",
    status: "active",
    emailVerifiedAt: Date.now()
  },
  deliveryFails = false
} = {}) {
  const users = new Map();

  if (user) {
    users.set(user.id, {
      ...user
    });
  }

  const resetTokens = new Map();
  const sessionsRevoked = [];
  const refreshTokensRevoked = [];
  const revocationOrder = [];
  const deliveredMessages = [];

  const userStore = {
    async getUserByEmail(email) {
      return [...users.values()].find(
        item => item.email.toLowerCase() === email
      ) || null;
    },

    async getUserById(userId) {
      return users.get(userId) || null;
    },

    async updatePasswordHash(userId, passwordHash) {
      const account = users.get(userId);

      if (!account) {
        throw new Error("User not found");
      }

      account.password_hash = passwordHash;
      return true;
    }
  };

  const resetManager = {
    async createResetToken(userId) {
      const token = `test-reset-token-${userId}`;

      resetTokens.set(token, {
        userId
      });

      return {
        token,
        expiresAt: Date.now() + 900000
      };
    },

    async consumeResetToken(token) {
      const record = resetTokens.get(token);

      if (!record) {
        return null;
      }

      resetTokens.delete(token);

      return {
        userId: record.userId
      };
    },

    async invalidateUserTokens(userId) {
      for (const [token, record] of resetTokens) {
        if (record.userId === userId) {
          resetTokens.delete(token);
        }
      }

      return {
        success: true
      };
    }
  };

  const sessionManager = {
    async revokeAllSessions(userId) {
      revocationOrder.push("sessions");
      sessionsRevoked.push(userId);
      return true;
    }
  };

  const refreshTokenManager = {
    revokeAllForUser(userId) { revocationOrder.push("refresh"); refreshTokensRevoked.push(userId); return 1; }
  };

  const delivery = {
    async sendPasswordReset(message) {
      if (deliveryFails) {
        throw new Error("Delivery failed");
      }

      deliveredMessages.push(message);
      return true;
    }
  };

  const service = new BalaBasePasswordResetService({
    userStore,
    resetManager,
    sessionManager,
    refreshTokenManager,
    delivery
  });

  return {
    service,
    users,
    resetTokens,
    sessionsRevoked,
    refreshTokensRevoked,
    revocationOrder,
    deliveredMessages
  };
}

try {
  await test("Reject missing user store", async () => {
    assert.throws(
      () => new BalaBasePasswordResetService({}),
      PasswordResetServiceError
    );
  });

  await test("Reject missing refresh-token revocation service", async () => {
    const environment = createEnvironment();
    assert.throws(() => new BalaBasePasswordResetService({
      userStore: environment.service.userStore,
      resetManager: environment.service.resetManager,
      sessionManager: environment.service.sessionManager,
      delivery: environment.service.delivery
    }), error => error.code === "INVALID_REFRESH_TOKEN_MANAGER");
  });

  await test("Reject missing delivery service", async () => {
    const environment = createEnvironment();

    assert.throws(
      () => new BalaBasePasswordResetService({
        userStore: {
          getUserByEmail: async () => null,
          updatePasswordHash: async () => true
        },
        resetManager: {
          createResetToken: async () => ({}),
          consumeResetToken: async () => null,
          invalidateUserTokens: async () => true
        },
        sessionManager: {
          revokeAllSessions: async () => true
        },
        refreshTokenManager: { revokeAllForUser: async () => true }
      }),
      PasswordResetServiceError
    );
  });

  await test("Normalize email addresses", async () => {
    const { service } = createEnvironment();

    assert.equal(
      service.normalizeEmail(" TEST@EXAMPLE.COM "),
      "test@example.com"
    );
  });

  await test("Reject invalid email addresses", async () => {
    const { service } = createEnvironment();

    assert.throws(
      () => service.normalizeEmail("not-an-email"),
      PasswordResetServiceError
    );
  });

  await test("Return generic response for an eligible account", async () => {
    const environment = createEnvironment();

    const response = await environment.service
      .requestPasswordReset("test@example.com");

    assert.equal(response.success, true);
    assert.equal(environment.deliveredMessages.length, 1);
  });

  await test("Return generic response for a missing account", async () => {
    const environment = createEnvironment();

    const response = await environment.service
      .requestPasswordReset("missing@example.com");

    assert.equal(response.success, true);
    assert.equal(environment.deliveredMessages.length, 0);
  });

  await test("Do not send reset instructions to unverified accounts", async () => {
    const environment = createEnvironment({
      user: {
        id: "user-002",
        email: "unverified@example.com",
        status: "active",
        emailVerifiedAt: null
      }
    });

    await environment.service.requestPasswordReset(
      "unverified@example.com"
    );

    assert.equal(environment.deliveredMessages.length, 0);
  });

  await test("Do not send reset instructions to disabled accounts", async () => {
    const environment = createEnvironment({
      user: {
        id: "user-003",
        email: "disabled@example.com",
        status: "disabled",
        emailVerifiedAt: Date.now()
      }
    });

    await environment.service.requestPasswordReset(
      "disabled@example.com"
    );

    assert.equal(environment.deliveredMessages.length, 0);
  });

  await test("Do not expose reset token in public response", async () => {
    const environment = createEnvironment();

    const response = await environment.service
      .requestPasswordReset("test@example.com");

    assert.equal(
      Object.hasOwn(response, "token"),
      false
    );
  });

  await test("Invalidate token when delivery fails", async () => {
    const environment = createEnvironment({
      deliveryFails: true
    });

    const response = await environment.service
      .requestPasswordReset("test@example.com");

    assert.equal(response.success, true);
    assert.equal(environment.resetTokens.size, 0);
  });

  await test("Reject a weak replacement password", async () => {
    const environment = createEnvironment();

    await assert.rejects(
      () => environment.service.completePasswordReset(
        "some-token",
        "short"
      ),
      PasswordResetServiceError
    );
  });

  await test("Reject an invalid reset token", async () => {
    const environment = createEnvironment();

    await assert.rejects(
      () => environment.service.completePasswordReset(
        "invalid-token",
        "A-Strong-Test-Password-2026"
      ),
      PasswordResetServiceError
    );
  });

  await test("Change password successfully", async () => {
    const environment = createEnvironment();

    const reset = await environment.service
      .requestPasswordReset("test@example.com");

    assert.equal(reset.success, true);

    const token = environment.deliveredMessages[0].token;
    const newPassword = "A-New-Strong-Password-2026";

    const result = await environment.service
      .completePasswordReset(token, newPassword);

    assert.equal(result.success, true);
    assert.equal(result.userId, "user-001");

    const account = environment.users.get("user-001");

    assert.ok(account.password_hash);

    assert.equal(
      await verifyPassword(
        newPassword,
        account.password_hash
      ),
      true
    );
  });

  await test("Revoke all sessions after password change", async () => {
    const environment = createEnvironment();

    await environment.service
      .requestPasswordReset("test@example.com");

    const token = environment.deliveredMessages[0].token;

    await environment.service.completePasswordReset(
      token,
      "A-New-Strong-Password-2026"
    );

    assert.deepEqual(
      environment.sessionsRevoked,
      ["user-001"]
    );
  });

  await test("Revoke all refresh-token families after password change", async () => {
    const environment = createEnvironment();
    await environment.service.requestPasswordReset("test@example.com");
    const token = environment.deliveredMessages[0].token;
    await environment.service.completePasswordReset(token, "A-New-Strong-Password-2026");
    assert.deepEqual(environment.refreshTokensRevoked, ["user-001"]);
  });

  await test("Revoke refresh families before sessions during password recovery", async () => {
    const environment = createEnvironment();
    await environment.service.requestPasswordReset("test@example.com");
    const token = environment.deliveredMessages[0].token;
    await environment.service.completePasswordReset(token, "A-New-Strong-Password-2026");
    assert.deepEqual(environment.revocationOrder, ["refresh", "sessions"]);
  });

  await test("Do not revoke access sessions when refresh-token revocation fails", async () => {
    const environment = createEnvironment();
    await environment.service.requestPasswordReset("test@example.com");
    const token = environment.deliveredMessages[0].token;
    environment.service.refreshTokenManager.revokeAllForUser = async () => {
      throw new Error("refresh store unavailable");
    };
    await assert.rejects(
      () => environment.service.completePasswordReset(token, "A-New-Strong-Password-2026"),
      /refresh store unavailable/
    );
    assert.deepEqual(environment.sessionsRevoked, []);
    assert.deepEqual(environment.refreshTokensRevoked, []);
    assert.equal(environment.users.get("user-001").password_hash, undefined);
  });

  await test("Refresh families are revoked even when access-session revocation fails", async () => {
    const environment = createEnvironment();
    await environment.service.requestPasswordReset("test@example.com");
    const token = environment.deliveredMessages[0].token;
    environment.service.sessionManager.revokeAllSessions = async () => {
      throw new Error("session store unavailable");
    };
    await assert.rejects(
      () => environment.service.completePasswordReset(token, "A-New-Strong-Password-2026"),
      /session store unavailable/
    );
    assert.deepEqual(environment.refreshTokensRevoked, ["user-001"]);
    assert.deepEqual(environment.sessionsRevoked, []);
    assert.equal(environment.users.get("user-001").password_hash, undefined);
  });

  await test("Do not commit a new password if outstanding reset-token invalidation fails", async () => {
    const environment = createEnvironment();
    const originalHash = `balabase-scrypt-v1${"a".repeat(32)}${"b".repeat(128)}`;
    environment.users.get("user-001").password_hash = originalHash;
    await environment.service.requestPasswordReset("test@example.com");
    const token = environment.deliveredMessages[0].token;
    environment.service.resetManager.invalidateUserTokens = async () => {
      throw new Error("reset token invalidation unavailable");
    };
    await assert.rejects(
      () => environment.service.completePasswordReset(token, "A-New-Strong-Password-2026"),
      /reset token invalidation unavailable/
    );
    assert.equal(environment.users.get("user-001").password_hash, originalHash);
    assert.deepEqual(environment.refreshTokensRevoked, ["user-001"]);
    assert.deepEqual(environment.sessionsRevoked, ["user-001"]);
  });

  await test("Reject reuse of a reset token", async () => {
    const environment = createEnvironment();

    await environment.service
      .requestPasswordReset("test@example.com");

    const token = environment.deliveredMessages[0].token;

    await environment.service.completePasswordReset(
      token,
      "A-New-Strong-Password-2026"
    );

    await assert.rejects(
      () => environment.service.completePasswordReset(
        token,
        "Another-Strong-Password-2026"
      ),
      PasswordResetServiceError
    );
  });

  await test("Revoke sessions before changing password and preserve old password if credential update fails", async () => {
    const environment = createEnvironment();
    await environment.service.requestPasswordReset("test@example.com");
    const token = environment.deliveredMessages[0].token;
    const account = environment.users.get("user-001");
    environment.service.userStore.updatePasswordHash = async () => {
      throw new Error("Simulated credential-store failure");
    };
    await assert.rejects(
      () => environment.service.completePasswordReset(token, "A-New-Strong-Password-2026"),
      /Simulated credential-store failure/
    );
    assert.deepEqual(environment.sessionsRevoked, ["user-001"]);
    assert.deepEqual(environment.refreshTokensRevoked, ["user-001"]);
    assert.deepEqual(environment.revocationOrder, ["refresh", "sessions"]);
    assert.equal(account.password_hash, undefined);
  });

} finally {
  console.log("\nPASSWORD RESET SERVICE TEST RESULTS");
  console.log("-----------------------------------");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log("-----------------------------------");

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL PASSWORD RESET SERVICE TESTS PASSED");
  }
}
