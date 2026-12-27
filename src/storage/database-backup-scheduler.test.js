import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseBackupPolicy } from "./database-backup-policy.js";
import { DatabaseBackupScheduler } from "./database-backup-scheduler.js";

function createFixture(overrides = {}) {
  const calls = {
    backups: [],
    records: [],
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

test("reports scheduler state", () => {
  const { scheduler } = createFixture();

  const status = scheduler.getStatus();

  assert.equal(status.enabled, true);
  assert.equal(status.running, false);
  assert.equal(status.scheduled, false);
  assert.equal(status.stopped, true);
});


test("waits for an active backup to finish before shutdown", async () => {
  let releaseBackup;
  const { scheduler } = createFixture({
    backupService: {
      createBackup() {
        return new Promise(resolve => {
          releaseBackup = () => resolve({
            success: true,
            backupPath: "/tmp/balabase-test-backups/wait.sqlite"
          });
        });
      }
    }
  });

  const active = scheduler.runOnce();
  await new Promise(resolve => setImmediate(resolve));

  let idle = false;
  const waiting = scheduler.waitForIdle().then(() => { idle = true; });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(idle, false);

  releaseBackup();
  await active;
  await waiting;

  assert.equal(idle, true);
  assert.equal(scheduler.getStatus().running, false);
});

test("runs post-backup maintenance after manifest recording", async () => {
  const events = [];
  const { scheduler } = createFixture({
    afterBackup: async ({ manifestEntry }) => {
      events.push(manifestEntry.id);
    }
  });

  await scheduler.runOnce();

  assert.deepEqual(events, ["test-backup-id"]);
});
