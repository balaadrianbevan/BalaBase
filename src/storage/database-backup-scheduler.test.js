import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseBackupPolicy } from "./database-backup-policy.js";
import { DatabaseBackupScheduler } from "./database-backup-scheduler.js";

function createFixture(overrides = {}) {
  const calls = {
    backups: [],
    records: [],
    remote: [],
    remoteRecords: [],
    retention: [],
    additionalBackups: [],
    additionalRetentions: [],
    errors: []
  };

  const policy = new DatabaseBackupPolicy({
    backupDirectory: "/tmp/balabase-test-backups",
    intervalMs: 5000
  });

  let callback;
  let timerCleared = false;

  const scheduler = new DatabaseBackupScheduler({
    policy,
    backupService: {
      async createBackup(options) {
        calls.backups.push(options);

        return {
          success: true,
          backupPath: options.destinationPath,
          createdAt: "2026-12-19T00:00:00.000Z"
        };
      }
    },
    manifest: {
      recordBackup(entry) {
        calls.records.push(entry);
        return { id: "test-backup-id", ...entry };
      },
      recordRemoteBackup(id, receipt) {
        calls.remoteRecords.push({ id, receipt });
        return { id, remoteBackup: receipt };
      },
      listBackups() {
        return calls.records;
      }
    },
    getAdapter: async () => ({ database: {} }),
    getSourcePath: async () => "/tmp/database.sqlite",
    clock: () => new Date("2026-12-19T00:00:00.000Z"),
    onError: (error) => calls.errors.push(error),
    timerApi: {
      setInterval(fn, interval) {
        callback = fn;
        assert.equal(interval, 5000);
        return 123;
      },
      clearInterval(id) {
        assert.equal(id, 123);
        timerCleared = true;
      }
    },
    ...overrides
  });

  return {
    scheduler,
    calls,
    getCallback: () => callback,
    wasTimerCleared: () => timerCleared
  };
}

test("runs one backup and records it in the manifest", async () => {
  const { scheduler, calls } = createFixture();

  const result = await scheduler.runOnce();

  assert.equal(result.success, true);
  assert.equal(calls.backups.length, 1);
  assert.equal(calls.records.length, 1);
  assert.equal(
    calls.records[0].backupPath,
    calls.backups[0].destinationPath
  );
});

test("runs configured remote-aware retention after recording a backup", async () => {
  const { scheduler, calls } = createFixture({
    retentionManager: {
      async pruneWithRemote(options) {
        calls.retention.push(options);
        return { success: true, removed: 0 };
      }
    }
  });
  const result = await scheduler.runOnce();
  assert.equal(result.retention.success, true);
  assert.equal(calls.retention.length, 1);
  assert.equal(calls.retention[0].keepLast, scheduler.policy.keepLast);
  assert.equal(calls.retention[0].maxAgeDays, scheduler.policy.maxAgeDays);
});

test("refuses a remote-required backup policy without a publisher", () => {
  assert.throws(() => createFixture({
    policy: { ...createFixture().scheduler.policy, remoteRequired: true }
  }).scheduler, /remote publisher/);
});

test("publishes the verified manifest backup when a remote publisher is configured", async () => {
  const { scheduler, calls } = createFixture({
    remotePublisher: {
      async publishBackup(options) {
        calls.remote.push(options);
        return { success: true, objectKey: "balabase/database-backups/test-backup-id.sqlite" };
      }
    }
  });
  const result = await scheduler.runOnce();
  assert.equal(result.success, true);
  assert.equal(result.remoteBackup.success, true);
  assert.equal(calls.remote.length, 1);
  assert.equal(calls.remote[0].backupId, "test-backup-id");
  assert.equal(calls.remote[0].backupPath, calls.backups[0].destinationPath);
  assert.equal(calls.remoteRecords.length, 1);
  assert.equal(calls.remoteRecords[0].receipt.objectKey, result.remoteBackup.objectKey);
});

test("reports remote publication failure without leaving scheduler locked", async () => {
  const { scheduler, calls } = createFixture({
    remotePublisher: {
      async publishBackup() { throw new Error("Remote upload unavailable."); }
    }
  });
  await assert.rejects(() => scheduler.runOnce(), /Remote upload unavailable/);
  assert.equal(calls.records.length, 1);
  assert.equal(scheduler.getStatus().running, false);
});

test("does not run when backup policy is disabled", async () => {
  const policy = new DatabaseBackupPolicy({
    backupDirectory: "/tmp/balabase-test-backups",
    enabled: false
  });

  const { scheduler, calls } = createFixture({ policy });

  const result = await scheduler.runOnce();

  assert.equal(result.skipped, true);
  assert.equal(calls.backups.length, 0);
});

test("starts and stops the scheduled timer", () => {
  const { scheduler, wasTimerCleared } = createFixture();

  assert.equal(scheduler.start(), true);
  assert.equal(scheduler.start(), false);
  assert.equal(scheduler.getStatus().scheduled, true);

  assert.equal(scheduler.stop(), true);
  assert.equal(wasTimerCleared(), true);
  assert.equal(scheduler.getStatus().scheduled, false);
});

test("rejects a missing source database path", async () => {
  const { scheduler } = createFixture({
    getSourcePath: async () => ""
  });

  await assert.rejects(
    scheduler.runOnce(),
    /source database path/
  );
});

test("prevents overlapping backup executions", async () => {
  let releaseBackup;

  const { scheduler } = createFixture({
    backupService: {
      createBackup() {
        return new Promise((resolve) => {
          releaseBackup = () => resolve({
            success: true,
            backupPath: "/tmp/balabase-test-backups/test.sqlite"
          });
        });
      }
    }
  });

  const first = scheduler.runOnce();

  await new Promise((resolve) => setImmediate(resolve));

  const second = await scheduler.runOnce();

  assert.equal(second.skipped, true);

  releaseBackup();
  await first;
});

test("runs an initial backup immediately when configured to do so", async () => {
  const { scheduler, calls } = createFixture({ runOnStart: true });
  assert.equal(scheduler.start(), true);
  await scheduler.waitForIdle();
  assert.equal(calls.backups.length, 1);
  assert.equal(calls.records.length, 1);
  assert.equal(scheduler.getStatus().running, false);
  scheduler.stop();
});

test("waits for an active backup before reporting idle", async () => {
  let releaseBackup;
  const { scheduler } = createFixture({
    backupService: {
      createBackup() {
        return new Promise(resolve => {
          releaseBackup = () => resolve({ success: true, backupPath: "/tmp/balabase-test-backups/wait.sqlite" });
        });
      }
    }
  });
  const first = scheduler.runOnce();
  await new Promise(resolve => setImmediate(resolve));
  let idleResolved = false;
  const idle = scheduler.waitForIdle().then(value => {
    idleResolved = true;
    return value;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(idleResolved, false);
  releaseBackup();
  await first;
  assert.equal(await idle, true);
  assert.equal(idleResolved, true);
});

test("reports scheduler state", () => {
  const { scheduler } = createFixture();

  const status = scheduler.getStatus();

  assert.equal(status.enabled, true);
  assert.equal(status.running, false);
  assert.equal(status.scheduled, false);
  assert.equal(status.stopped, true);
});


test("runs file-content snapshot and retention hooks around the database retention cycle", async () => {
  const { scheduler, calls } = createFixture({
    afterBackup: async context => {
      calls.additionalBackups.push(context);
      return { success: true, snapshotId: context.manifestEntry.id };
    },
    afterRetention: async context => {
      calls.additionalRetentions.push(context);
      return { success: true, pruned: 0 };
    }
  });
  const result = await scheduler.runOnce();
  assert.equal(result.success, true);
  assert.equal(result.additionalBackup.success, true);
  assert.equal(result.additionalRetention.success, true);
  assert.equal(calls.additionalBackups.length, 1);
  assert.equal(calls.additionalRetentions.length, 1);
  assert.equal(calls.additionalBackups[0].manifestEntry.id, "test-backup-id");
  assert.equal(calls.additionalRetentions[0].retainedEntries.length, 1);
});

test("fails the scheduled backup when file-content snapshot generation fails", async () => {
  const { scheduler } = createFixture({
    afterBackup: async () => { throw new Error("file snapshot failed"); }
  });
  await assert.rejects(scheduler.runOnce(), /file snapshot failed/);
  assert.equal(scheduler.getStatus().running, false);
});

test("requires manifest listing when post-retention hooks are configured", () => {
  const { scheduler } = createFixture();
  const options = {
    policy: scheduler.policy,
    backupService: { createBackup: async () => ({ success: true, backupPath: "/tmp/x.sqlite" }) },
    manifest: { recordBackup() {} },
    getAdapter: async () => ({}),
    getSourcePath: async () => "/tmp/source.sqlite",
    afterRetention: async () => ({ success: true })
  };
  assert.throws(() => new DatabaseBackupScheduler(options), /listBackups/);
});
