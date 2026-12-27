
/*
 * BALABASE DATABASE BACKUP ALERT DEDUPLICATOR TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";

import {
  DatabaseBackupAlertDeduplicator
} from "./database-backup-alert-deduplicator.js";

const deduplicator = new DatabaseBackupAlertDeduplicator({
  cooldownMs: 1000
});

const critical = {
  type: "backup_health_critical",
  severity: "critical"
};

assert.equal(
  deduplicator.shouldSuppress(critical, 1000),
  false
);

deduplicator.record(critical, 1000);

assert.equal(
  deduplicator.shouldSuppress(critical, 1500),
  true
);

assert.equal(
  deduplicator.shouldSuppress(critical, 2000),
  false
);

const warning = {
  type: "backup_health_degraded",
  severity: "warning"
};

assert.equal(
  deduplicator.shouldSuppress(warning, 1500),
  false
);

deduplicator.record(warning, 1500);

assert.equal(deduplicator.size(), 2);

deduplicator.clear(critical);

assert.equal(deduplicator.size(), 1);

deduplicator.clear();

assert.equal(deduplicator.size(), 0);

assert.throws(
  () => new DatabaseBackupAlertDeduplicator({
    cooldownMs: -1
  }),
  TypeError
);

assert.throws(
  () => deduplicator.record({}, 1000),
  TypeError
);

assert.throws(
  () => deduplicator.shouldSuppress(critical, -1),
  TypeError
);

const zeroCooldown = new DatabaseBackupAlertDeduplicator({
  cooldownMs: 0
});

zeroCooldown.record(critical, 100);

assert.equal(
  zeroCooldown.shouldSuppress(critical, 100),
  false
);

console.log("Backup alert deduplicator tests passed.");
