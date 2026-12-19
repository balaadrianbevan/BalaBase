
/*
 * BALABASE DATABASE BACKUP ALERT DEDUPLICATION
 * INTEGRATION TESTS
 *
 * Version: 1.0.0
 */

import assert from "node:assert/strict";

import {
  DatabaseBackupAlertManager
} from "./database-backup-alert-manager.js";

import {
  DatabaseBackupAlertDeduplicator
} from "./database-backup-alert-deduplicator.js";

const statuses = [
  "critical",
  "critical",
  "critical",
  "healthy",
  "critical"
];

let index = 0;

const healthHistory = [];
const alertHistory = [];

const manager = new DatabaseBackupAlertManager({
  monitor: {
    async inspect() {
      return {
        status: statuses[index++],
        checks: [],
        checkedAt: new Date().toISOString()
      };
    }
  },

  healthStore: {
    append(snapshot) {
      healthHistory.push(snapshot);
      return snapshot;
    },

    latest() {
      return healthHistory.length
        ? healthHistory[healthHistory.length - 1]
        : null;
    }
  },

  alertStore: {
    append(alert) {
      const stored = {
        ...alert,
        id: `integration-${alertHistory.length + 1}`
      };

      alertHistory.push(stored);
      return stored;
    }
  },

  deduplicator: new DatabaseBackupAlertDeduplicator({
    cooldownMs: 60000
  })
});

const results = [];

for (let i = 0; i < statuses.length; i++) {
  results.push(await manager.evaluate());
}

assert.equal(results[0].alertCount, 1);
assert.equal(results[1].suppressedCount, 1);
assert.equal(results[2].suppressedCount, 1);

assert.equal(
  results[3].alerts[0].type,
  "backup_health_recovered"
);

assert.equal(
  results[4].alerts[0].type,
  "backup_health_critical"
);

assert.equal(healthHistory.length, 5);
assert.equal(alertHistory.length, 3);

console.log(
  "Backup alert deduplication integration tests passed."
);
