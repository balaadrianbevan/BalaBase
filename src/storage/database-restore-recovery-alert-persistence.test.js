
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT PERSISTENCE TESTS
 * Version: 1.0.1
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryIncidentStore
} from "./database-restore-recovery-incident-store.js";

import {
  DatabaseRestoreRecoveryAlertManager
} from "./database-restore-recovery-alert-manager.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-alert-persistence-")
);

const filePath = join(directory, "incidents.json");

function createManager(report, notifications, events) {
  const incidentStore =
    new DatabaseRestoreRecoveryIncidentStore({
      filePath
    });

  const manager = new DatabaseRestoreRecoveryAlertManager({
    healthMonitor: {
      run() {
        return report.current;
      }
    },
    policy: {
      alertOnRecovery: true,
      shouldAlert(value) {
        return value.healthy === false &&
          value.issues.length > 0;
      }
    },
    notifier: {
      async notify(notification) {
        notifications.push(notification);
      }
    },
    eventRecorder: {
      record(event) {
        events.push(event);
      }
    },
    incidentStore
  });

  return {
    manager,
    incidentStore
  };
}

async function test(name, callback) {
  // Each test must start from an isolated persistence state.
  // Multiple managers inside one test still share this file.
  rmSync(filePath, { force: true });
  await callback();
  process.stdout.write(`PASS ${name}\n`);
}

try {
  await test("restores active incident state after manager restart", async () => {
    const report = {
      current: {
        healthy: false,
        status: "degraded",
        destinationPath: "/tmp/database.sqlite",
        issues: [{ code: "DESTINATION_LOCKED" }]
      }
    };

    const notifications = [];
    const events = [];

    const first = createManager(
      report,
      notifications,
      events
    );

    await first.manager.check();

    const second = createManager(
      report,
      notifications,
      events
    );

    assert.equal(
      second.manager.getActiveIncident().incidentKey,
      "DESTINATION_LOCKED"
    );
  });

  await test("suppresses duplicate alert after restart", async () => {
    const report = {
      current: {
        healthy: false,
        status: "degraded",
        destinationPath: "/tmp/database.sqlite",
        issues: [{ code: "DESTINATION_LOCKED" }]
      }
    };

    const notifications = [];
    const events = [];

    const first = createManager(
      report,
      notifications,
      events
    );

    await first.manager.check();

    const second = createManager(
      report,
      notifications,
      events
    );

    const result = await second.manager.check();

    assert.equal(result.duplicateSuppressed, true);
    assert.equal(notifications.length, 1);
  });

  await test("persists incident resolution", async () => {
    const report = {
      current: {
        healthy: false,
        status: "degraded",
        destinationPath: "/tmp/database.sqlite",
        issues: [{ code: "DESTINATION_LOCKED" }]
      }
    };

    const notifications = [];
    const events = [];

    const first = createManager(
      report,
      notifications,
      events
    );

    await first.manager.check();

    report.current = {
      healthy: true,
      status: "healthy",
      destinationPath: "/tmp/database.sqlite",
      issues: []
    };

    await first.manager.check();

    const reopened =
      new DatabaseRestoreRecoveryIncidentStore({
        filePath
      });

    assert.equal(reopened.getActiveIncident(), null);
    assert.equal(reopened.list()[0].status, "resolved");
  });

  await test("records a new incident after the previous one is resolved", async () => {
    const report = {
      current: {
        healthy: false,
        status: "degraded",
        destinationPath: "/tmp/database.sqlite",
        issues: [{ code: "DESTINATION_LOCKED" }]
      }
    };

    const notifications = [];
    const events = [];

    const manager = createManager(
      report,
      notifications,
      events
    );

    await manager.manager.check();

    report.current = {
      healthy: true,
      status: "healthy",
      destinationPath: "/tmp/database.sqlite",
      issues: []
    };

    await manager.manager.check();

    report.current = {
      healthy: false,
      status: "degraded",
      destinationPath: "/tmp/database.sqlite",
      issues: [{ code: "AUDIT_INTEGRITY_FAILED" }]
    };

    await manager.manager.check();

    const records = manager.incidentStore.list();

    assert.equal(records.length, 2);
    assert.equal(records[0].status, "resolved");
    assert.equal(records[1].status, "active");
  });

  process.stdout.write(
    "\nAlert persistence tests passed: 4\n"
  );
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
