
/*
 * BALABASE AUTH RATE LIMIT TESTS
 * Module: Authentication Request Protection
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  BalaBaseAuthRateLimit,
  AUTH_RATE_LIMITS
} from "./auth-rate-limit.js";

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

test("Create authentication rate limiter", () => {
  const protection = new BalaBaseAuthRateLimit();

  assert.ok(protection);
});

test("Define login rate limit", () => {
  assert.equal(
    AUTH_RATE_LIMITS.login.maxRequests,
    5
  );
});

test("Define registration rate limit", () => {
  assert.equal(
    AUTH_RATE_LIMITS.registration.maxRequests,
    3
  );
});

test("Recognize login endpoint", () => {
  const protection = new BalaBaseAuthRateLimit();

  const policy = protection.getPolicy(
    "/api/auth/login",
    "POST"
  );

  assert.ok(policy);
  assert.equal(policy.maxRequests, 5);
});

test("Preserve strict login policy when a query string is present", () => {
  const protection = new BalaBaseAuthRateLimit();
  const policy = protection.getPolicy("/api/auth/login?next=%2Fdashboard", "POST");
  assert.equal(policy.maxRequests, AUTH_RATE_LIMITS.login.maxRequests);
  assert.equal(policy.path, "/api/auth/login");
});

test("Apply explicit rate limits to all new security-sensitive auth endpoints", () => {
  const protection = new BalaBaseAuthRateLimit();
  for (const [route, method] of [
    ["/api/auth/password-reset/request", "POST"],
    ["/api/auth/password-reset/confirm", "POST"],
    ["/api/auth/password/change", "POST"],
    ["/api/auth/verification/request", "POST"],
    ["/api/auth/verification/confirm", "POST"],
    ["/api/auth/mfa/enrollment", "POST"],
    ["/api/auth/mfa/confirm", "POST"],
    ["/api/auth/mfa/disable", "POST"],
    ["/api/auth/refresh", "POST"],
    ["/api/auth/logout", "POST"],
    ["/api/auth/sessions", "GET"]
  ]) {
    assert.ok(protection.getPolicy(route, method), `Missing policy for ${method} ${route}`);
  }
  assert.ok(protection.getPolicy("/api/auth/me", "GET"));
  const firstDevicePolicy = protection.getPolicy("/api/auth/sessions/session-identifier-123456", "DELETE");
  const secondDevicePolicy = protection.getPolicy("/api/auth/sessions/another-session-identifier-123", "DELETE");
  assert.equal(firstDevicePolicy.path, secondDevicePolicy.path);
});

test("Ignore unrelated endpoints", () => {
  const protection = new BalaBaseAuthRateLimit();

  const result = protection.getPolicy(
    "/api/projects",
    "POST"
  );

  assert.equal(result, null);
});

test("Allow requests within login limit", () => {
  const protection = new BalaBaseAuthRateLimit();

  const request = {
    url: "/api/auth/login",
    method: "POST",
    socket: {
      remoteAddress: "127.0.0.11"
    }
  };

  const result = protection.check(request);

  assert.equal(result.limited, false);
  assert.equal(result.remaining, 4);
});

test("Block requests exceeding login limit", () => {
  const protection = new BalaBaseAuthRateLimit();

  const request = {
    url: "/api/auth/login",
    method: "POST",
    socket: {
      remoteAddress: "127.0.0.12"
    }
  };

  for (let i = 0; i < 5; i++) {
    protection.check(request);
  }

  const result = protection.check(request);

  assert.equal(result.limited, true);
  assert.equal(result.status, 429);
  assert.ok(result.retryAfterMs > 0);
});

test("Use independent client addresses", () => {
  const protection = new BalaBaseAuthRateLimit();

  const first = protection.check({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "127.0.0.13" }
  });

  const second = protection.check({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "127.0.0.14" }
  });

  assert.equal(first.limited, false);
  assert.equal(second.limited, false);
});

test("Ignore forwarded client addresses unless the socket peer is explicitly trusted", () => {
  const protection = new BalaBaseAuthRateLimit();
  const first = protection.getClientKey({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "192.0.2.30" },
    headers: { "x-forwarded-for": "198.51.100.1" }
  }, "/api/auth/login");
  const second = protection.getClientKey({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "192.0.2.30" },
    headers: { "x-forwarded-for": "203.0.113.2" }
  }, "/api/auth/login");
  assert.equal(first, second);
  assert.match(first, /192\.0\.2\.30$/);
});

test("Use the first untrusted address in a forwarded chain from a configured proxy", () => {
  const protection = new BalaBaseAuthRateLimit({
    trustedProxyCidrs: ["10.0.0.0/8"]
  });
  const key = protection.getClientKey({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "10.0.0.2" },
    headers: { "x-forwarded-for": "198.51.100.20, 10.0.0.1" }
  }, "/api/auth/login");
  assert.match(key, /198\.51\.100\.20$/);
});

test("Reject invalid trusted proxy CIDR configuration", () => {
  assert.throws(
    () => new BalaBaseAuthRateLimit({ trustedProxyCidrs: ["10.0.0.0/99"] }),
    /outside its address-family range/
  );
});

test("Fail closed when the persistent limiter throws", () => {
  const protection = new BalaBaseAuthRateLimit({
    limiter: { consume() { throw new Error("database unavailable"); } }
  });
  const result = protection.check({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "127.0.0.20" }
  });
  assert.equal(result.limited, true);
  assert.equal(result.status, 503);
  assert.equal(result.message, "Request protection is temporarily unavailable.");
});

test("Return HTTP 503 and do not call handler when limiter storage fails", async () => {
  const protection = new BalaBaseAuthRateLimit({
    limiter: { consume() { throw new Error("database unavailable"); } }
  });
  let statusCode;
  let body;
  let handlerCalled = false;
  const response = {
    writeHead(status) { statusCode = status; },
    end(value) { body = JSON.parse(value); }
  };
  await protection.middleware(() => { handlerCalled = true; })({
    url: "/api/auth/login", method: "POST", socket: { remoteAddress: "127.0.0.21" }
  }, response);
  assert.equal(statusCode, 503);
  assert.equal(body.code, "RATE_LIMIT_UNAVAILABLE");
  assert.equal(handlerCalled, false);
});

test("Reject invalid limiter configuration", () => {
  assert.throws(
    () => new BalaBaseAuthRateLimit({
      limiter: {}
    }),
    TypeError
  );
});

test("Reject invalid middleware handler", () => {
  const protection = new BalaBaseAuthRateLimit();

  assert.throws(
    () => protection.middleware(null),
    TypeError
  );
});

test("Return HTTP 429 from middleware", async () => {
  const protection = new BalaBaseAuthRateLimit();

  const request = {
    url: "/api/auth/login",
    method: "POST",
    socket: {
      remoteAddress: "127.0.0.15"
    }
  };

  for (let i = 0; i < 5; i++) {
    protection.check(request);
  }

  let statusCode;
  let responseBody;
  let responseHeaders;

  const response = {
    writeHead(status, headers) {
      statusCode = status;
      responseHeaders = headers;
    },
    end(body) {
      responseBody = JSON.parse(body);
    }
  };

  let handlerCalled = false;

  const handler = protection.middleware(() => {
    handlerCalled = true;
  });

  await handler(request, response);

  assert.equal(statusCode, 429);
  assert.equal(handlerCalled, false);
  assert.equal(responseBody.code, "RATE_LIMIT_EXCEEDED");
  assert.ok(responseHeaders["Retry-After"]);
});

console.log("\nBALABASE AUTH RATE LIMIT TEST RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL AUTH RATE LIMIT TESTS PASSED");
}
