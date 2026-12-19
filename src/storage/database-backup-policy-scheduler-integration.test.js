import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseBackupPolicy } from "./database-backup-policy.js";
import { DatabaseBackupScheduler } from "./database-backup-scheduler.js";

test("backup policy controls scheduler execution and manifest recording", async () => {
  const policy = new DatabaseBackupPolicy({
    backupDirectory: "/tmp/balabase-integration-backups",
    enabled: true,
    intervalMs: 60000,
    keepLast: 7,
    maxAgeDays: 21,
    rate: 200
  });

  const recorded = [];
  const created = [];

  const scheduler = new DatabaseBackupScheduler({
    policy,

    backupService: {
      async createBackup(options) {
        created.push(options);

        return {
          success: true,
          backupPath: options.destinationPath,
          createdAt: "2026-12-19T00:00:00.000Z"
        };
      }
    },

    manifest: {
      recordBackup(entry) {
        recorded.push(entry);
        return { id: "integration-backup", ...entry };
      }
    },

    getAdapter: async () => ({
      database: {
        prepare() {}
      }
    }),

    getSourcePath: async () => "/tmp/balabase-source.sqlite",

    clock: () => new Date("2026-12-19T00:00:00.000Z")
  });

  const result = await scheduler.runOnce();

  assert.equal(result.success, true);
  assert.equal(created.length, 1);
  assert.equal(recorded.length, 1);

  assert.equal(created[0].rate, 200);
  assert.equal(
    recorded[0].backupPath,
    created[0].destinationPath
  );

  assert.ok(
    created[0].destinationPath.startsWith(
      policy.backupDirectory
    )
  );
});

test("disabled policy prevents backup creation", async () => {
  const policy = new DatabaseBackupPolicy({
    backupDirectory: "/tmp/balabase-disabled-backups",
    enabled: false
  });

  let backupCalls = 0;

  const scheduler = new DatabaseBackupScheduler({
    policy,

    backupService: {
      async createBackup() {
        backupCalls++;
        throw new Error("Should not run.");
      }
    },

    manifest: {
      recordBackup() {
        throw new Error("Should not record.");
      }
    },

    getAdapter: async () => ({}),
    getSourcePath: async () => "/tmp/source.sqlite"
  });

  const result = await scheduler.runOnce();

  assert.equal(result.skipped, true);
  assert.equal(backupCalls, 0);
});
