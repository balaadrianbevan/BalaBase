import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createAuthenticationRoutes } from "./auth-routes.js";

test("production session and refresh cookies support partitioned cross-site dashboard requests", async () => {
  const authenticationSystem = {
    registration: {},
    login: { async login() {
      return {
        success: true,
        message: "Login successful.",
        user: { id: "user-partition-test", email: "test@example.invalid", status: "active" },
        session: { token: "opaque-session-token-for-partition-test", expiresAt: Date.now() + 60000 }
      };
    }},
    logout: { async logout() { return { success: true }; } },
    sessionManager: { async validateSession() { return null; } },
    userStore: { async getUserById() { return null; } },
    refreshTokens: { issue() { return { token: "r".repeat(43), expiresAt: new Date(Date.now() + 86400000).toISOString() }; } },
    securityAudit: { record() { return true; } }
  };
  const handler = createAuthenticationRoutes(authenticationSystem, {
    secureCookies: true,
    allowedOrigin: "https://balaadrianbevan.github.io"
  });
  const server = createServer((request, response) => handler(request, response));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://balaadrianbevan.github.io"
      },
      body: JSON.stringify({ identifier: "test@example.invalid", password: "not-used-in-this-stub" })
    });
    assert.equal(response.status, 200);
    const cookies = response.headers.getSetCookie().join("\n");
    assert.match(cookies, /__Host-balabase_session=.*HttpOnly/);
    assert.match(cookies, /__Host-balabase_session=.*SameSite=None/);
    assert.match(cookies, /__Host-balabase_session=.*Secure/);
    assert.match(cookies, /__Host-balabase_session=.*Partitioned/);
    assert.match(cookies, /balabase_refresh=.*SameSite=None/);
    assert.match(cookies, /balabase_refresh=.*Secure/);
    assert.match(cookies, /balabase_refresh=.*Partitioned/);
    const body = await response.json();
    assert.equal(body.sessionToken, undefined);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
