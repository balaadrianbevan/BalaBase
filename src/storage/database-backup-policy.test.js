import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseBackupPolicy } from "./database-backup-policy.js";

const validOptions = {
  backupDirectory: "./data/backups"
};

test("creates a valid default backup policy", () => {
  const policy = new DatabaseBackupPolicy(validOptions);

  assert.equal(policy.enabled, true);
  assert.equal(policy.remoteRequired, false);
  assert.equal(policy.intervalMs, 86400000);
  assert.equal(policy.keepLast, 10);
  assert.equal(policy.maxAgeDays, 30);
  assert.equal(policy.rate, 100);
});

test("resolves the backup directory", () => {
  const policy = new DatabaseBackupPolicy(validOptions);

  assert.ok(policy.backupDirectory.startsWith("/"));
});

test("supports custom backup policy settings", () => {
  const policy = new DatabaseBackupPolicy({
    ...validOptions,
    enabled: false,
    remoteRequired: true,
    intervalMs: 3600000,
    keepLast: 5,
    maxAgeDays: 14,
    rate: 250
  });

  assert.equal(policy.enabled, false);
  assert.equal(policy.remoteRequired, true);
  assert.equal(policy.intervalMs, 3600000);
  assert.equal(policy.keepLast, 5);
  assert.equal(policy.maxAgeDays, 14);
  assert.equal(policy.rate, 250);
});

test("rejects invalid backup directories", () => {
  assert.throws(
    () => new DatabaseBackupPolicy({ backupDirectory: "" }),
    /backupDirectory/
  );
});

test("rejects invalid scheduling intervals", () => {
  assert.throws(
    () => new DatabaseBackupPolicy({
      ...validOptions,
      intervalMs: 0
    }),
    /intervalMs/
  );
});

test("rejects invalid retention settings", () => {
  assert.throws(
    () => new DatabaseBackupPolicy({
      ...validOptions,
      keepLast: 0
    }),
    /keepLast/
  );

  assert.throws(
    () => new DatabaseBackupPolicy({
      ...validOptions,
      maxAgeDays: -1
    }),
    /maxAgeDays/
  );
});

test("rejects invalid backup rates", () => {
  assert.throws(
    () => new DatabaseBackupPolicy({
      ...validOptions,
      rate: 10001
    }),
    /rate/
  );
});

test("returns a serializable policy snapshot", () => {
  const policy = new DatabaseBackupPolicy(validOptions);
  const snapshot = policy.toJSON();

  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.remoteRequired, false);
  assert.equal(snapshot.keepLast, 10);
  assert.equal(typeof snapshot.backupDirectory, "string");
  assert.equal(Object.isFrozen(policy), true);
});

test("rejects invalid remote backup requirement flags", () => {
  assert.throws(() => new DatabaseBackupPolicy({
    ...validOptions, remoteRequired: "yes"
  }), /remoteRequired/);
});
