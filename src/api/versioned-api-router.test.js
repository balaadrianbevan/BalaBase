import test from "node:test";
import assert from "node:assert/strict";
import { resolveVersionedApiRequest } from "./versioned-api-router.js";

test("maps versioned project requests to existing handlers and preserves query", () => {
  assert.deepEqual(
    resolveVersionedApiRequest("/api/v1/projects/demo", "?limit=10"),
    {
      version: "v1",
      pathname: "/api/projects/demo",
      requestUrl: "/api/projects/demo?limit=10"
    }
  );
});

test("does not rewrite non-versioned API paths", () => {
  assert.equal(resolveVersionedApiRequest("/api/projects/demo"), null);
  assert.equal(resolveVersionedApiRequest("/health"), null);
});

test("rejects unsupported and malformed versioned paths", () => {
  assert.throws(
    () => resolveVersionedApiRequest("/api/v2/projects"),
    error => error.code === "UNSUPPORTED_API_VERSION"
  );
  assert.throws(() => resolveVersionedApiRequest("/api/v1/../admin"));
});

test("rejects malformed query input", () => {
  assert.throws(() => resolveVersionedApiRequest("/api/v1/projects", "limit=1"));
});
