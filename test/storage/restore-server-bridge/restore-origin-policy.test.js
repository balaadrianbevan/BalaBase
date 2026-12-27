import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreOriginPolicy
} from "../../../src/storage/restore-server-bridge/restore-origin-policy.js";

test("accepts the configured origin", () => {
  const policy = new RestoreOriginPolicy({
    allowedOrigin: "https://example.com"
  });

  assert.equal(
    policy.validate({
      headers: {
        origin: "https://example.com"
      }
    }),
    true
  );
});

test("rejects a different origin", () => {
  const policy = new RestoreOriginPolicy({
    allowedOrigin: "https://example.com"
  });

  assert.equal(
    policy.validate({
      headers: {
        origin: "https://attacker.example"
      }
    }),
    false
  );
});

test("rejects missing origin", () => {
  const policy = new RestoreOriginPolicy({
    allowedOrigin: "https://example.com"
  });

  assert.equal(
    policy.validate({ headers: {} }),
    false
  );
});

test("rejects an invalid configured origin", () => {
  assert.throws(
    () => new RestoreOriginPolicy({
      allowedOrigin: "not-an-origin"
    }),
    /Invalid configured allowed origin/
  );
});
