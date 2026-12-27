
/*
 * BALABASE DATABASE BACKUP ALERT STORE TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  readFileSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseBackupAlertStore
} from "./database-backup-alert-store.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-alert-store-")
);

try {
  const filePath = join(directory, "alerts.json");

  const store = new DatabaseBackupAlertStore({
    filePath,
    maxEntries: 2
  });

  assert.equal(store.list().length, 0);
  assert.equal(store.latest(), null);

  const first = store.append({
    type: "backup_health_degraded",
    severity: "warning",
    message: "Backup health degraded.",
    healthStatus: "degraded"
  });

  assert.ok(first.id);
  assert.ok(first.createdAt);

  store.append({
    type: "backup_health_critical",
    severity: "critical",
    message: "Backup health critical.",
    healthStatus: "critical"
  });

  store.append({
    type: "backup_health_recovered",
    severity: "info",
    message: "Backup health recovered.",
    healthStatus: "healthy"
  });

  const alerts = store.list();

  assert.equal(alerts.length, 2);
  assert.equal(
    alerts[1].type,
    "backup_health_recovered"
  );

  assert.equal(
    store.latest().severity,
    "info"
  );

  assert.throws(
    () => store.append({
      type: "",
      severity: "warning",
      message: "Invalid",
      healthStatus: "degraded"
    }),
    TypeError
  );

  assert.throws(
    () => store.append({
      type: "invalid",
      severity: "unknown",
      message: "Invalid",
      healthStatus: "degraded"
    }),
    TypeError
  );

  const persisted = JSON.parse(
    readFileSync(filePath, "utf8")
  );

  assert.equal(persisted.version, 1);
  assert.equal(persisted.alerts.length, 2);

  console.log("Backup alert store tests passed.");
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
