import test from "node:test";
import assert from "node:assert/strict";
import { BalaBaseRestoreRateLimit } from "./restore-rate-limit.js";

function limiter(maxRequests = 1) {
  const seen = new Map();
  return new BalaBaseRestoreRateLimit({
    maxRequests,
    limiter: {
      consume(key) {
        const count = (seen.get(key) ?? 0) + 1;
        seen.set(key, count);
        return { allowed: count <= maxRequests, remaining: Math.max(0, maxRequests - count), resetAt: Date.now() + 60000, retryAfterMs: 60000 };
      }
    }
  });
}
test("rate limits the platform restore route by socket peer address", () => {
  const limit = limiter(1);
  const req = { method: "POST", url: "/api/platform/database/restore", socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "203.0.113.1" } };
  assert.equal(limit.getRoute(req), "platform");
  assert.equal(limit.check(req).limited, false);
  assert.equal(limit.check(req).limited, true);
});
test("keeps project restore rate limits scoped separately", () => {
  const limit = limiter(1);
  const req = { method: "POST", url: "/api/database/projects/project-1/restore", socket: { remoteAddress: "127.0.0.1" } };
  assert.equal(limit.getRoute(req), "project-1");
  assert.equal(limit.check(req).limited, false);
  assert.equal(limit.check(req).limited, true);
});

test("rate limits latest backup-set discovery for platform operators", () => {
  const limit = limiter(1);
  const req = { method: "GET", url: "/api/platform/database/backup-sets/latest", socket: { remoteAddress: "127.0.0.1" } };
  assert.equal(limit.getRoute(req), "platform-backup-set-read");
  assert.equal(limit.check(req).limited, false);
  assert.equal(limit.check(req).limited, true);
});
