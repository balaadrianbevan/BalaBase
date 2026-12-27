import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreRequestValidator
} from "../../../src/storage/restore-runtime-integration/restore-request-validator.js";

import {
  RestoreRouteMatcher
} from "../../../src/storage/restore-runtime-integration/restore-route-matcher.js";

test("accepts valid restore request", () => {
  const validator = new RestoreRequestValidator();

  const result = validator.validate({
    backupPath: "/backups/database.sqlite",
    destinationPath: "/data/database.sqlite",
    offlineConfirmed: true
  });

  assert.equal(result.offlineConfirmed, true);
  assert.ok(Object.isFrozen(result));
});

test("rejects client-supplied identity fields", () => {
  const validator = new RestoreRequestValidator();

  assert.throws(
    () => validator.validate({
      backupPath: "/backups/database.sqlite",
      destinationPath: "/data/database.sqlite",
      principalId: "attacker",
      role: "owner"
    }),
    /Unsupported restore request field/
  );
});

test("rejects invalid SHA-256 values", () => {
  const validator = new RestoreRequestValidator();

  assert.throws(
    () => validator.validate({
      backupPath: "/backups/database.sqlite",
      destinationPath: "/data/database.sqlite",
      expectedSha256: "invalid"
    }),
    /Invalid expected SHA-256/
  );
});

test("matches only the intended restore endpoint", () => {
  const matcher = new RestoreRouteMatcher();

  assert.deepEqual(
    matcher.match("/api/database/projects/project-1/restore"),
    { projectId: "project-1" }
  );

  assert.equal(
    matcher.match("/api/database/projects/project-1"),
    null
  );
});
