
/*
 * BALABASE DATABASE BACKUP ALERT MANAGER TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";

import { DatabaseBackupAlertManager } from
  "./database-backup-alert-manager.js";

import { DatabaseBackupAlertPolicy } from
  "./database-backup-alert-policy.js";

const snapshots = [
  {
    status: "critical",
    checkedAt: "2026-12-19T08:00:00.000Z",
    backupCount: 0,
    verifiedCount: 0,
    failedCount: 0,
    checks: []
  },
  {
    status: "degraded",
    checkedAt: "2026-12-19T08:05:00.000Z",
    backupCount: 1,
    verifiedCount: 1,
    failedCount: 0,
    checks: []
  },
  {
    status: "healthy",
    checkedAt: "2026-12-19T08:10:00.000Z",
    backupCount: 1,
    verifiedCount: 1,
    failedCount: 0,
    checks: []
  }
];

let snapshotIndex = 0;

const monitor = {
  async inspect() {
    return snapshots[snapshotIndex++];
  }
};

const healthHistory = [];

const healthStore = {
  append(snapshot) {
    const stored = {
      ...snapshot,
      checks: [...snapshot.checks]
    };

    healthHistory.push(stored);
    return stored;
  },

  latest() {
    return healthHistory.length
      ? healthHistory[healthHistory.length - 1]
      : null;
  }
};

const alertHistory = [];

const alertStore = {
  append(alert) {
    const stored = {
      ...alert,
      id: `alert-${alertHistory.length + 1}`
    };

    alertHistory.push(stored);
    return stored;
  }
};

const manager = new DatabaseBackupAlertManager({
  monitor,
  healthStore,
  alertStore,
  policy: new DatabaseBackupAlertPolicy()
});

const first = await manager.evaluate();

assert.equal(first.snapshot.status, "critical");
assert.equal(first.alertCount, 1);
assert.equal(first.alerts[0].severity, "critical");

const second = await manager.evaluate();

assert.equal(second.snapshot.status, "degraded");
assert.equal(second.alertCount, 1);
assert.equal(second.alerts[0].severity, "warning");

const third = await manager.evaluate();

assert.equal(third.snapshot.status, "healthy");
assert.equal(third.alertCount, 1);
assert.equal(
  third.alerts[0].type,
  "backup_health_recovered"
);

assert.equal(healthHistory.length, 3);
assert.equal(alertHistory.length, 3);

const invalidManager = new DatabaseBackupAlertManager({
  monitor: {
    async inspect() {
      return { status: "unknown" };
    }
  },
  healthStore,
  alertStore
});

await assert.rejects(
  () => invalidManager.evaluate(),
  /invalid health snapshot/
);

console.log("Backup alert manager tests passed.");
