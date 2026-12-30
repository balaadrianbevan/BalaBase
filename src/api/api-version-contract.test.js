import test from "node:test";
import assert from "node:assert/strict";
import { parseVersionedApiPath } from "./api-version-contract.js";

test("parses a supported version and resource path", () => {
  assert.deepEqual(parseVersionedApiPath("/api/v1/projects"), {
    version: "v1",
    resourcePath: "/projects"
  });
});

test("rejects unversioned, malformed and unsupported paths", () => {
  assert.throws(() => parseVersionedApiPath("/api/projects"), /versioned/);
  assert.throws(() => parseVersionedApiPath("/api/v0/projects"), /invalid/);
  assert.throws(() => parseVersionedApiPath("/api/v2/projects"), error => error.code === "UNSUPPORTED_API_VERSION");
  assert.throws(() => parseVersionedApiPath("/api/v1/../admin"), /invalid/);
});

test("rejects duplicate or malformed supported-version configuration", () => {
  assert.throws(
    () => parseVersionedApiPath("/api/v1/projects", ["v1", "v1"]),
    /Supported API versions are invalid/
  );
  assert.throws(
    () => parseVersionedApiPath("/api/v1/projects", ["latest"]),
    /Supported API versions are invalid/
  );
});

test("rejects encoded traversal, encoded separators and malformed path escapes", () => {
  for (const pathname of [
    "/api/v1/%2e%2e/admin",
    "/api/v1/%2E/admin",
    "/api/v1/projects%2fadmin",
    "/api/v1/projects%5cadmin",
    "/api/v1/%",
    "/api/v1/%00"
  ]) {
    assert.throws(
      () => parseVersionedApiPath(pathname),
      error => error.code === "INVALID_API_VERSION"
    );
  }
});
