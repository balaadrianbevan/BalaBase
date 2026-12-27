import test from "node:test";
import assert from "node:assert/strict";

import {
  TigrisRemoteRestoreRequestValidator
} from "../../../src/storage/restore-runtime-integration/tigris-remote-restore-request-validator.js";

import {
  RestoreRouteMatcher
} from "../../../src/storage/restore-runtime-integration/restore-route-matcher.js";

const validRequest = () => ({
  snapshotId: "12345678-1234-1234-1234-123456789abc",
  databaseBackupKey: "database/file-metadata/backup-2026.sqlite",
  databaseBackupSha256: "A".repeat(64)
});

test("accepts a valid remote snapshot request and normalizes its digest", () => {
  const validator = new TigrisRemoteRestoreRequestValidator();
  const result = validator.validate(validRequest());

  assert.equal(result.snapshotId, "12345678-1234-1234-1234-123456789abc");
  assert.equal(result.databaseBackupKey, "database/file-metadata/backup-2026.sqlite");
  assert.equal(result.databaseBackupSha256, "a".repeat(64));
  assert.ok(Object.isFrozen(result));
});

test("rejects caller-supplied filesystem paths", () => {
  const validator = new TigrisRemoteRestoreRequestValidator();

  assert.throws(
    () => validator.validate({
      ...validRequest(),
      destinationPath: "/var/data/restore.sqlite"
    }),
    /Unsupported remote restore request field/
  );
});

test("rejects caller-supplied identity and authorization fields", () => {
  const validator = new TigrisRemoteRestoreRequestValidator();

  assert.throws(
    () => validator.validate({
      ...validRequest(),
      principalId: "attacker",
      role: "owner",
      projectId: "another-project"
    }),
    /Unsupported remote restore request field/
  );
});

test("rejects invalid snapshot IDs, object keys, and digests", () => {
  const validator = new TigrisRemoteRestoreRequestValidator();

  assert.throws(
    () => validator.validate({ ...validRequest(), snapshotId: "../other" }),
    /snapshot ID/
  );
  assert.throws(
    () => validator.validate({
      ...validRequest(),
      databaseBackupKey: "database/users/other.sqlite"
    }),
    /object key/
  );
  assert.throws(
    () => validator.validate({
      ...validRequest(),
      databaseBackupSha256: "invalid"
    }),
    /SHA-256/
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
