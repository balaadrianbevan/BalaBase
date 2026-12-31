import test from "node:test";
import assert from "node:assert/strict";

import { RestoreRequestValidator } from "../../../src/storage/restore-runtime-integration/restore-request-validator.js";
import { RestoreRouteMatcher } from "../../../src/storage/restore-runtime-integration/restore-route-matcher.js";

test("accepts valid legacy local restore request", () => {
  const result = new RestoreRequestValidator().validate({
    backupPath: "/backups/database.sqlite",
    destinationPath: "/data/database.sqlite",
    offlineConfirmed: true
  });
  assert.equal(result.offlineConfirmed, true);
  assert.ok(Object.isFrozen(result));
});

test("accepts a strictly validated paired remote snapshot request", () => {
  const result = new RestoreRequestValidator().validate({
    snapshotId: "12345678-1234-1234-1234-123456789abc",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "A".repeat(64)
  });
  assert.equal(result.databaseBackupSha256, "a".repeat(64));
  assert.ok(Object.isFrozen(result));
});

test("rejects client-supplied identity fields", () => {
  assert.throws(() => new RestoreRequestValidator().validate({
    backupPath: "/backups/database.sqlite",
    destinationPath: "/data/database.sqlite",
    principalId: "attacker",
    role: "owner"
  }), /Unsupported restore request field/);
});

test("rejects incomplete or malformed remote snapshot metadata", () => {
  const validator = new RestoreRequestValidator();
  assert.throws(() => validator.validate({
    snapshotId: "not-a-uuid",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "a".repeat(64)
  }), /Invalid paired remote restore request/);
  assert.throws(() => validator.validate({
    snapshotId: "12345678-1234-1234-1234-123456789abc",
    databaseBackupKey: "../outside.sqlite",
    databaseBackupSha256: "a".repeat(64)
  }), /Invalid paired remote restore request/);
});

test("rejects invalid SHA-256 values", () => {
  assert.throws(() => new RestoreRequestValidator().validate({
    backupPath: "/backups/database.sqlite",
    destinationPath: "/data/database.sqlite",
    expectedSha256: "invalid"
  }), /Invalid expected SHA-256/);
});

test("matches only the intended restore endpoint", () => {
  const matcher = new RestoreRouteMatcher();
  assert.deepEqual(matcher.match("/api/database/projects/project-1/restore"), { projectId: "project-1" });
  assert.equal(matcher.match("/api/database/projects/project-1"), null);
});
