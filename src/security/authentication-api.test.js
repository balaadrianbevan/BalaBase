
/*
 * BALABASE AUTHENTICATION API TESTS
 * Module: HTTP Route Integration Tests
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";

import {
  createAuthenticationRoutes
} from "../api/auth-routes.js";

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

async function runTests() {
  let activeToken = null;
  let activeRefreshToken = null;
  let refreshSequence = 0;
  const auditEvents = [];
  const revocationOrder = [];
  let registeredUser = null;
  let registrationAttempts = 0;
  let phoneRegistrationAttempts = 0;
  const phoneUser = { id: "user-test-001", email: null, phoneNumber: "+256700123456", status: "active" };

  const user = {
    id: "user-test-001",
    email: "test@balabase.test",
    status: "active"
  };

  const authenticationSystem = {
    registration: {
      async register({ email, phoneNumber, password }) {
        assert.ok(email || phoneNumber);
        assert.ok(password);
        if (phoneNumber) {
          phoneRegistrationAttempts += 1;
          if (phoneRegistrationAttempts > 1) {
            const error = new Error("An account with this phone number already exists.");
            error.code = "PHONE_ALREADY_EXISTS";
            throw error;
          }
          return { success: true, message: "Account created.", user: phoneUser };
        }
        registrationAttempts += 1;
        if (registrationAttempts > 1) {
          const error = new Error("An account with this email already exists.");
          error.code = "EMAIL_ALREADY_EXISTS";
          throw error;
        }

        registeredUser = user;

        return {
          success: true,
          message: "Account created.",
          user
        };
      }
    },

    login: {
      async login({ email, identifier, password }) {
        const loginIdentifier = identifier || email;
        if (loginIdentifier !== user.email || password !== "BalaBase-Test-2026!") {
          const error = new Error("Invalid email or password.");
          error.code = "INVALID_CREDENTIALS";
          error.userId = user.id;
          throw error;
        }

        activeToken = "test-session-token-123456789";

        return {
          success: true,
          message: "Login successful.",
          user,
          session: {
            token: activeToken,
            expiresAt: Date.now() + 60000
          }
        };
      }
    },

    logout: {
      async logout(token) {
        assert.equal(token, activeToken);
        revocationOrder.push("access-session");
        activeToken = null;

        return {
          success: true,
          message: "Logged out."
        };
      }
    },

    sessionManager: {
      async validateSession(token) {
        if (token !== activeToken) return null;
        return { userId: user.id };
      }
    },
    refreshTokens: {
      issue(userId) {
        assert.equal(userId, user.id);
        activeRefreshToken = "r".repeat(42) + "A";
        return { token: activeRefreshToken, expiresAt: new Date(Date.now() + 86400000).toISOString() };
      },
      async revoke(token) {
        await Promise.resolve();
        revocationOrder.push("refresh-token");
        if (token !== activeRefreshToken) return false;
        activeRefreshToken = null;
        return true;
      },
      async revokeForSession() {
        await Promise.resolve();
        revocationOrder.push("refresh-tokens");
        return 1;
      },
      async revokeAllForUser() {
        await Promise.resolve();
        revocationOrder.push("all-refresh-tokens");
        activeRefreshToken = null;
        return 1;
      }
    },
    renewSessionFromRefresh: async token => {
      assert.equal(token, activeRefreshToken);
      activeRefreshToken = "r".repeat(42) + String.fromCharCode(66 + (++refreshSequence % 20));
      activeToken = "refreshed-session-token-123456789";
      return {
        userId: user.id,
        refreshToken: activeRefreshToken,
        session: { token: activeToken, sessionId: "123e4567-e89b-42d3-a456-426614174000", expiresAt: new Date(Date.now() + 60000).toISOString() }
      };
    },
    sessionAdministration: {
      async listSessionsForUser() { return []; },
      async revokeSessionById() { revocationOrder.push("access-session"); return true; },
      async revokeAllSessionsForUser() { revocationOrder.push("all-access-sessions"); activeToken = null; return true; }
    },
    securityAudit: { record(event) { auditEvents.push(event); return { eventId: "audit-test" }; }, listForUser(userId) { assert.equal(userId, user.id); return auditEvents; } },
    credentialManagement: {
      async changePassword({ userId, currentPassword, newPassword }) {
        assert.equal(userId, user.id);
        assert.equal(currentPassword, "Current-Password-2026!");
        assert.equal(newPassword, "Replacement-Password-2026!");
        return { success: true, userId, message: "Password changed. Sign in again on your devices." };
      }
    },

    userStore: {
      async getUserById(id) {
        await Promise.resolve();
        if (id !== user.id) return null;
        return registeredUser;
      }
    },

    emailVerification: {
      async requestVerification(email) {
        assert.equal(email, user.email);
        return { success: true, message: "If an eligible account exists, verification instructions will be sent." };
      },
      async verifyEmail(token) {
        assert.equal(token, "opaque-verification-token");
        return { success: true, alreadyVerified: false, userId: user.id };
      }
    }
  };

  const handler = createAuthenticationRoutes(
    authenticationSystem,
    {
      secureCookies: false,
      allowedOrigin: "http://localhost:3000"
    }
  );

  const server = createServer((request, response) => {
    handler(request, response);
  });

  await new Promise(resolve => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const baseURL = `http://127.0.0.1:${address.port}`;

  async function request(route, options = {}) {
    return fetch(`${baseURL}${route}`, {
      ...options,
      headers: {
        ...(options.headers || {})
      }
    });
  }

  try {
    // Route creation
    test("Create authentication route handler", () => {
      assert.equal(typeof handler, "function");
    });

    // Unknown route
    const unknown = await request("/api/auth/unknown");

    test("Reject unknown routes", () => {
      assert.equal(unknown.status, 404);
    });

    // Wrong HTTP method
    const wrongMethod = await request("/api/auth/login");

    test("Reject incorrect HTTP methods", () => {
      assert.equal(wrongMethod.status, 405);
    });

    // Reject requests from unapproved origins
    const badOrigin = await request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://unapproved.example"
      },
      body: JSON.stringify({})
    });

    test("Reject unapproved request origins", () => {
      assert.equal(badOrigin.status, 403);
    });

    // Registration
    const registration = await request(
      "/api/auth/register",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000"
        },
        body: JSON.stringify({
          email: user.email,
          password: "BalaBase-Test-2026!"
        })
      }
    );

    const registrationBody = await registration.json();

    test("Register an account through HTTP without disclosing account identifiers", () => {
      assert.equal(registration.status, 202);
      assert.deepEqual(registrationBody, {
        success: true,
        message: "If this contact can be registered, account setup can continue."
      });
    });

    const phoneRegistration = await request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ phoneNumber: phoneUser.phoneNumber, password: "BalaBase-Test-2026!" })
    });
    const phoneRegistrationBody = await phoneRegistration.json();
    test("Register a phone-only account through HTTP without exposing account existence", () => {
      assert.equal(phoneRegistration.status, 202);
      assert.deepEqual(phoneRegistrationBody, {
        success: true,
        message: "If this contact can be registered, account setup can continue."
      });
    });

    const duplicatePhoneRegistration = await request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ phoneNumber: phoneUser.phoneNumber, password: "BalaBase-Test-2026!" })
    });
    test("Return the same generic response for an existing phone number", async () => {
      assert.equal(duplicatePhoneRegistration.status, 202);
      assert.deepEqual(await duplicatePhoneRegistration.json(), phoneRegistrationBody);
    });

    const duplicateRegistration = await request("/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000"
      },
      body: JSON.stringify({
        email: user.email,
        password: "BalaBase-Test-2026!"
      })
    });
    const duplicateRegistrationBody = await duplicateRegistration.json();

    test("Return the same registration response for an existing email", () => {
      assert.equal(duplicateRegistration.status, registration.status);
      assert.deepEqual(duplicateRegistrationBody, registrationBody);
    });

    // Email verification request
    const verificationRequest = await request(
      "/api/auth/verification/request",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000"
        },
        body: JSON.stringify({ email: user.email })
      }
    );

    test("Request email verification through HTTP", () => {
      assert.equal(verificationRequest.status, 200);
    });

    // Email verification confirmation
    const verificationConfirm = await request(
      "/api/auth/verification/confirm",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000"
        },
        body: JSON.stringify({ token: "opaque-verification-token" })
      }
    );

    test("Confirm email verification through HTTP and record the verified account", () => {
      assert.equal(verificationConfirm.status, 200);
      assert.ok(auditEvents.some(event =>
        event.eventType === "auth.email_verified" && event.userId === user.id
      ));
    });

    // Failed login must be audited without recording the submitted email or password.
    const failedLogin = await request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000"
      },
      body: JSON.stringify({ email: user.email, password: "incorrect-password" })
    });
    test("Reject invalid credentials and record a secret-free audit event", () => {
      assert.equal(failedLogin.status, 401);
      const event = auditEvents.find(item => item.eventType === "auth.login.failed");
      assert.ok(event);
      assert.equal(event.userId, user.id);
      assert.deepEqual(event.details, { method: "password" });
    });

    const originalAuditRecord = authenticationSystem.securityAudit.record;
    authenticationSystem.securityAudit.record = () => {
      throw new Error("simulated audit database outage");
    };
    const auditFailedLogin = await request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000"
      },
      body: JSON.stringify({
        email: user.email,
        password: "BalaBase-Test-2026!"
      })
    });
    authenticationSystem.securityAudit.record = originalAuditRecord;
    const auditFailureCookies = auditFailedLogin.headers.get("set-cookie") || "";
    test("Do not issue a usable session when successful-login audit persistence fails", () => {
      assert.equal(auditFailedLogin.status, 500);
      assert.equal(activeToken, null);
      assert.equal(activeRefreshToken, null);
      assert.match(auditFailureCookies, /Max-Age=0/);
    });

    // Login
    const login = await request(
      "/api/auth/login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000"
        },
        body: JSON.stringify({
          email: user.email,
          password: "BalaBase-Test-2026!"
        })
      }
    );

    const loginBody = await login.json();
    let cookie = login.headers.get("set-cookie");

    test("Log in through HTTP", () => {
      assert.equal(login.status, 200);
      assert.equal(loginBody.success, true);
      assert.ok(cookie);
      assert.ok(cookie.includes("HttpOnly"));
      assert.ok(cookie.includes("SameSite=Strict"));
      assert.equal(
        loginBody.sessionToken,
        undefined
      );
    });

    const auditRecordBeforeRefresh = authenticationSystem.securityAudit.record;
    authenticationSystem.securityAudit.record = () => {
      throw new Error("simulated audit database outage");
    };
    const auditFailedRefresh = await request("/api/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
      },
      body: JSON.stringify({})
    });
    authenticationSystem.securityAudit.record = auditRecordBeforeRefresh;
    const failedRefreshCookies = auditFailedRefresh.headers.get("set-cookie") || "";
    test("Revoke renewed credentials when refresh audit persistence fails", () => {
      assert.equal(auditFailedRefresh.status, 500);
      assert.equal(activeRefreshToken, null);
      assert.equal(revocationOrder.at(-1), "access-session");
      assert.match(failedRefreshCookies, /Max-Age=0/);
    });

    const replacementLogin = await request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000"
      },
      body: JSON.stringify({
        email: user.email,
        password: "BalaBase-Test-2026!"
      })
    });
    cookie = replacementLogin.headers.get("set-cookie");
    test("Allow a clean login after failed refresh cleanup", () => {
      assert.equal(replacementLogin.status, 200);
      assert.ok(cookie);
    });

    // Refresh-token rotation
    const refreshMatch = cookie.match(/balabase_refresh=([A-Za-z0-9_-]{43})/);
    const refresh = await request("/api/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
      },
      body: JSON.stringify({})
    });
    const refreshBody = await refresh.json();
    const refreshedCookies = refresh.headers.get("set-cookie");

    test("Rotate refresh token and issue a replacement session cookie", () => {
      assert.equal(refresh.status, 200);
      assert.equal(refreshBody.success, true);
      assert.ok(refreshedCookies.includes("balabase_refresh="));
      assert.ok(refreshedCookies.includes("balabase_session=refreshed-session-token-123456789"));
    });
    cookie = refreshedCookies;

    // Current user
    const me = await request("/api/auth/me", {
      headers: {
        Cookie: cookie.split(";")[0]
      }
    });

    const meBody = await me.json();

    test("Retrieve the authenticated user", () => {
      assert.equal(me.status, 200);
      assert.equal(meBody.user.id, user.id);
    });

    const securityEvents = await request("/api/auth/security-events", {
      headers: { Cookie: cookie.split(";")[0] }
    });
    const securityEventsBody = await securityEvents.json();
    test("Expose only the authenticated account security event history", () => {
      assert.equal(securityEvents.status, 200);
      assert.ok(Array.isArray(securityEventsBody.events));
      assert.ok(securityEventsBody.events.some(event => event.eventType === "auth.login.failed"));
    });

    // Missing session
    const noSession = await request("/api/auth/me");

    test("Reject requests without a session", () => {
      assert.equal(noSession.status, 401);
    });

    const sessionRevocation = await request(
      "/api/auth/sessions/123e4567-e89b-42d3-a456-426614174000",
      {
        method: "DELETE",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: cookie.split(";")[0]
        }
      }
    );
    test("Revoke device refresh credentials before deleting its access session", () => {
      assert.equal(sessionRevocation.status, 200);
      assert.deepEqual(revocationOrder.slice(-2), ["refresh-tokens", "access-session"]);
    });

    const configuredRefreshTokens = authenticationSystem.refreshTokens;
    authenticationSystem.refreshTokens = null;
    const revocationWithoutRefreshStore = await request(
      "/api/auth/sessions/123e4567-e89b-42d3-a456-426614174000",
      {
        method: "DELETE",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: cookie.split(";")[0]
        }
      }
    );
    authenticationSystem.refreshTokens = configuredRefreshTokens;
    test("Fail closed without refresh-token revocation and preserve the access session", () => {
      assert.equal(revocationWithoutRefreshStore.status, 503);
      assert.deepEqual(revocationOrder.slice(-2), ["refresh-tokens", "access-session"]);
    });

    const originalDeviceRefreshRevoke = authenticationSystem.refreshTokens.revokeForSession;
    const deviceFailureOrderStart = revocationOrder.length;
    authenticationSystem.refreshTokens.revokeForSession = async () => {
      await Promise.resolve();
      revocationOrder.push("refresh-revocation-failed");
      throw new Error("simulated refresh-store outage");
    };
    const deviceRevocationFailure = await request(
      "/api/auth/sessions/123e4567-e89b-42d3-a456-426614174000",
      {
        method: "DELETE",
        headers: {
          Origin: "http://localhost:3000",
          Cookie: cookie.split(";")[0]
        }
      }
    );
    authenticationSystem.refreshTokens.revokeForSession = originalDeviceRefreshRevoke;
    test("Do not delete an access session when asynchronous device refresh revocation fails", () => {
      assert.equal(deviceRevocationFailure.status, 500);
      assert.deepEqual(revocationOrder.slice(deviceFailureOrderStart), ["refresh-revocation-failed"]);
    });

    const passwordChange = await request("/api/auth/password/change", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie.split(";")[0]
      },
      body: JSON.stringify({
        currentPassword: "Current-Password-2026!",
        newPassword: "Replacement-Password-2026!"
      })
    });
    const passwordChangeBody = await passwordChange.json();
    test("Change password through authenticated API and clear sessions", () => {
      assert.equal(passwordChange.status, 200);
      assert.equal(passwordChangeBody.success, true);
      assert.equal(passwordChangeBody.userId, undefined);
      assert.ok(passwordChange.headers.get("set-cookie").includes("Max-Age=0"));
    });

    // Logout with both the access and refresh cookies.
    const savedRefreshService = authenticationSystem.refreshTokens;
    const priorOrderLength = revocationOrder.length;
    authenticationSystem.refreshTokens = null;
    const unavailableLogout = await request("/api/auth/logout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
      },
      body: JSON.stringify({})
    });
    authenticationSystem.refreshTokens = savedRefreshService;
    test("Logout fails closed when refresh-token revocation is unavailable", () => {
      assert.equal(unavailableLogout.status, 503);
      assert.equal(revocationOrder.length, priorOrderLength);
    });

    const originalLogoutRefreshRevoke = authenticationSystem.refreshTokens.revoke;
    const logoutFailureOrderStart = revocationOrder.length;
    authenticationSystem.refreshTokens.revoke = async () => {
      await Promise.resolve();
      revocationOrder.push("refresh-revocation-failed");
      throw new Error("simulated refresh-store outage");
    };
    const logoutRevocationFailure = await request("/api/auth/logout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
      },
      body: JSON.stringify({})
    });
    authenticationSystem.refreshTokens.revoke = originalLogoutRefreshRevoke;
    test("Do not delete an access session when asynchronous logout refresh revocation fails", () => {
      assert.equal(logoutRevocationFailure.status, 500);
      assert.deepEqual(revocationOrder.slice(logoutFailureOrderStart), ["refresh-revocation-failed"]);
    });

    const logout = await request(
      "/api/auth/logout",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
        },
        body: JSON.stringify({})
      }
    );

    test("Log out through HTTP", () => {
      assert.equal(logout.status, 200);
      assert.ok(
        logout.headers.get("set-cookie").includes("Max-Age=0")
      );
      assert.deepEqual(revocationOrder.slice(-2), ["refresh-token", "access-session"]);
    });

    // Logout must also invalidate a renewable credential when the access
    // cookie is already absent or expired.
    activeRefreshToken = "r".repeat(42) + "Z";
    const refreshOnlyLogout = await request("/api/auth/logout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: `balabase_refresh=${activeRefreshToken}`
      },
      body: JSON.stringify({})
    });
    test("Revoke a refresh credential even when the access cookie is absent", () => {
      assert.equal(refreshOnlyLogout.status, 200);
      assert.equal(activeRefreshToken, null);
      assert.ok(refreshOnlyLogout.headers.get("set-cookie").includes("Max-Age=0"));
      assert.equal(revocationOrder.at(-1), "refresh-token");
    });

    // Confirm session was revoked
    const afterLogout = await request("/api/auth/me", {
      headers: {
        Cookie: cookie.split(";")[0]
      }
    });

    test("Reject the session after HTTP logout", () => {
      assert.equal(afterLogout.status, 401);
    });

    const originalRenewSession = authenticationSystem.renewSessionFromRefresh;
    authenticationSystem.renewSessionFromRefresh = async () => {
      const error = new Error("Refresh token is invalid or expired.");
      error.code = "INVALID_REFRESH_TOKEN";
      throw error;
    };
    const invalidRefreshResponse = await request("/api/auth/refresh", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
      }
    });
    authenticationSystem.renewSessionFromRefresh = originalRenewSession;
    test("Clear invalid refresh cookies after expiry", () => {
      assert.equal(invalidRefreshResponse.status, 401);
      assert.ok(invalidRefreshResponse.headers.get("set-cookie").includes("Max-Age=0"));
    });

    authenticationSystem.renewSessionFromRefresh = async () => {
      const error = new Error("Refresh token replay detected.");
      error.code = "REFRESH_TOKEN_REPLAY_DETECTED";
      error.userId = user.id;
      throw error;
    };
    const replayResponse = await request("/api/auth/refresh", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: cookie.split(", ").map(value => value.split(";")[0]).join("; ")
      }
    });
    authenticationSystem.renewSessionFromRefresh = originalRenewSession;
    test("Revoke every refresh-token family before all access sessions after replay", () => {
      assert.equal(replayResponse.status, 401);
      assert.deepEqual(revocationOrder.slice(-2), ["all-refresh-tokens", "all-access-sessions"]);
    });

  } catch (error) {
    console.error("AUTHENTICATION API TEST ERROR:");
    console.error(error);
    failed++;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  console.log("\nBALABASE AUTHENTICATION API RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL AUTHENTICATION API TESTS PASSED");
  }
}

await runTests();
