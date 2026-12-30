import assert from "node:assert/strict";
import { test } from "node:test";
import { BalaBaseAuthRateLimit } from "./auth-rate-limit.js";

test("awaits an asynchronous shared limiter before allowing an auth request", async () => {
  let consumed = false;
  const limiter = {
    async consume(key, options) {
      await Promise.resolve();
      consumed = true;
      assert.match(key, /^\/api\/auth\/login:/);
      assert.equal(options.maxRequests, 5);
      return { allowed: true, remaining: 4, resetAt: 60_000, retryAfterMs: 0 };
    }
  };
  const guard = new BalaBaseAuthRateLimit({ limiter });
  const result = await guard.checkAsync({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "192.0.2.10" }
  });
  assert.equal(consumed, true);
  assert.equal(result.limited, false);
  assert.equal(result.remaining, 4);
});

test("returns 429 from async middleware when shared storage denies a request", async () => {
  const guard = new BalaBaseAuthRateLimit({
    limiter: { async consume() { return { allowed: false, remaining: 0, resetAt: 10_000, retryAfterMs: 5000 }; } }
  });
  let status;
  let body;
  let called = false;
  const handler = guard.middleware(async () => { called = true; });
  await handler({ url: "/api/auth/login", method: "POST", socket: { remoteAddress: "192.0.2.11" } }, {
    writeHead(code) { status = code; },
    end(value) { body = JSON.parse(value); }
  });
  assert.equal(status, 429);
  assert.equal(body.code, "RATE_LIMIT_EXCEEDED");
  assert.equal(called, false);
});

test("fails closed when asynchronous shared storage is unavailable", async () => {
  const guard = new BalaBaseAuthRateLimit({
    limiter: { async consume() { throw new Error("database unavailable"); } }
  });
  await assert.rejects(guard.checkAsync({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "192.0.2.12" }
  }), /database unavailable/);
});

test("uses the forwarded client address only when the immediate socket peer is trusted", async () => {
  const limiterKeys = [];
  const guard = new BalaBaseAuthRateLimit({
    trustedProxyCidrs: ["10.20.0.0/16"],
    limiter: {
      async consume(key, options) {
        limiterKeys.push(key);
        return { allowed: true, remaining: options.maxRequests - 1, resetAt: 60_000, retryAfterMs: 0 };
      }
    }
  });
  const request = {
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "10.20.1.8" },
    headers: { "x-forwarded-for": "198.51.100.23, 10.20.1.7" }
  };
  const result = await guard.checkAsync(request);
  assert.equal(result.limited, false);
  assert.equal(limiterKeys[0], "/api/auth/login:198.51.100.23");
});

test("ignores forwarded client addresses from an untrusted socket peer", async () => {
  const limiterKeys = [];
  const guard = new BalaBaseAuthRateLimit({
    trustedProxyCidrs: ["10.20.0.0/16"],
    limiter: {
      async consume(key) {
        limiterKeys.push(key);
        return { allowed: true, remaining: 4, resetAt: 60_000, retryAfterMs: 0 };
      }
    }
  });
  await guard.checkAsync({
    url: "/api/auth/login",
    method: "POST",
    socket: { remoteAddress: "192.0.2.44" },
    headers: { "x-forwarded-for": "203.0.113.99" }
  });
  assert.equal(limiterKeys[0], "/api/auth/login:192.0.2.44");
});
