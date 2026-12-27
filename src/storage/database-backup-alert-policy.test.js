
/*
 * BALABASE DATABASE BACKUP ALERT POLICY TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";
import { DatabaseBackupAlertPolicy } from "./database-backup-alert-policy.js";

const policy = new DatabaseBackupAlertPolicy();

const healthy = { status: "healthy" };
const degraded = { status: "degraded" };
const critical = { status: "critical" };

assert.equal(policy.evaluate(healthy).length, 0);

assert.equal(
  policy.evaluate(degraded)[0].severity,
  "warning"
);

assert.equal(
  policy.evaluate(critical)[0].severity,
  "critical"
);

const recovery = policy.evaluate(
  healthy,
  critical
);

assert.equal(recovery.length, 1);
assert.equal(
  recovery[0].type,
  "backup_health_recovered"
);

const noRecovery = policy.evaluate(
  healthy,
  healthy
);

assert.equal(noRecovery.length, 0);

const disabledPolicy = new DatabaseBackupAlertPolicy({
  alertOnDegraded: false,
  alertOnCritical: false,
  alertOnRecovery: false
});

assert.equal(
  disabledPolicy.evaluate(critical).length,
  0
);

assert.throws(
  () => new DatabaseBackupAlertPolicy({
    alertOnCritical: "yes"
  }),
  TypeError
);

assert.throws(
  () => policy.evaluate({ status: "unknown" }),
  TypeError
);

assert.throws(
  () => policy.evaluate(healthy, { status: "unknown" }),
  TypeError
);

console.log("Backup alert policy tests passed.");
