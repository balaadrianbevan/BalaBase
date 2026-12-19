
/*
 * BALABASE DATABASE BACKUP ALERT MANAGER TESTS
 * Version: 1.1.0
 */

import assert from "node:assert/strict";

import {
  DatabaseBackupAlertManager
} from "./database-backup-alert-manager.js";

import {
  DatabaseBackupAlertPolicy
} from "./database-backup-alert-policy.js";

import {
  DatabaseBackupAlertDeduplicator
} from "./database-backup-alert-deduplicator.js";

const snapshots = [
  { status: "critical", checks: [] },
  { status: "degraded", checks: [] },
  { status: "healthy", checks: [] }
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
  policy: new DatabaseBackupAlertPolicy(),
  deduplicator: new DatabaseBackupAlertDeduplicator({
    cooldownMs: 60000
  })
});

const first = await manager.evaluate();

assert.equal(first.snapshot.status, "critical");
assert.equal(first.alertCount, 1);
assert.equal(first.suppressedCount, 0);

const second = await manager.evaluate();

assert.equal(second.snapshot.status, "degraded");
assert.equal(second.alertCount, 1);

const third = await manager.evaluate();

assert.equal(third.snapshot.status, "healthy");
assert.equal(third.alertCount, 1);

assert.equal(healthHistory.length, 3);
assert.equal(alertHistory.length, 3);

const duplicateSnapshots = [
  { status: "critical", checks: [] },
  { status: "critical", checks: [] }
];

let duplicateIndex = 0;

const duplicateHealthHistory = [];
const duplicateAlerts = [];

const duplicateManager = new DatabaseBackupAlertManager({
  monitor: {
    async inspect() {
      return duplicateSnapshots[duplicateIndex++];
    }
  },

  healthStore: {
    append(snapshot) {
      duplicateHealthHistory.push(snapshot);
      return snapshot;
    },

    latest() {
      return duplicateHealthHistory.length
        ? duplicateHealthHistory[
            duplicateHealthHistory.length - 1
          ]
        : null;
    }
  },

  alertStore: {
    append(alert) {
      duplicateAlerts.push(alert);
      return alert;
    }
  },

  deduplicator: new DatabaseBackupAlertDeduplicator({
    cooldownMs: 60000
  })
});

const duplicateFirst = await duplicateManager.evaluate();
const duplicateSecond = await duplicateManager.evaluate();

assert.equal(duplicateFirst.alertCount, 1);
assert.equal(duplicateSecond.alertCount, 0);
assert.equal(duplicateSecond.suppressedCount, 1);
assert.equal(duplicateAlerts.length, 1);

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
