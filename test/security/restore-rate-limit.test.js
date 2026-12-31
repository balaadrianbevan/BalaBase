import test from "node:test";
import assert from "node:assert/strict";

import {
  BalaBaseRestoreRateLimit
} from "../../src/security/restore-rate-limit.js";

test("limits restore requests by socket address and project", () => {
  const calls = [];
  const limiter = new BalaBaseRestoreRateLimit({
    maxRequests: 2,
    windowMs: 60_000,
    limiter: {
      consume: (key, policy) => {
        calls.push({ key, policy });
        return calls.length <= 2
          ? { allowed: true, remaining: 2 - calls.length, resetAt: 100 }
          : { allowed: false, retryAfterMs: 5000 };
      }
    }
  });

  const request = {
    method: "POST",
    url: "/api/database/projects/project-1/restore",
    socket: { remoteAddress: "127.0.0.1" },
    headers: { "x-forwarded-for": "203.0.113.50" }
  };

  assert.equal(limiter.check(request).limited, false);
  assert.equal(limiter.check(request).limited, false);

  const blocked = limiter.check(request);
  assert.equal(blocked.limited, true);
  assert.equal(blocked.status, 429);
  assert.match(calls[0].key, /127\.0\.0\.1$/);
  assert.doesNotMatch(calls[0].key, /203\.0\.113\.50/);
});

test("fails closed when a restore request has no socket address", () => {
  const limiter = new BalaBaseRestoreRateLimit();
  const result = limiter.check({
    method: "POST",
    url: "/api/database/projects/project-1/restore",
    socket: {}
  });

  assert.equal(result.limited, true);
  assert.equal(result.status, 503);
});

test("does not limit unrelated endpoints or methods", () => {
  const limiter = new BalaBaseRestoreRateLimit();

  assert.equal(limiter.check({
    method: "GET",
    url: "/api/database/projects/project-1/restore",
    socket: { remoteAddress: "127.0.0.1" }
  }).limited, false);

  assert.equal(limiter.check({
    method: "POST",
    url: "/api/database/projects/project-1",
    socket: { remoteAddress: "127.0.0.1" }
  }).limited, false);
});
