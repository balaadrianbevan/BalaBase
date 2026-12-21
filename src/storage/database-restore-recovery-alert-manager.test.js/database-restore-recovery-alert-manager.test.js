
/*
 * BALABASE DATABASE RESTORE RECOVERY ALERT MANAGER TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryAlertManager
} from "./database-restore-recovery-alert-manager.js";

function fixture() {
  let report = {
    healthy: false,
    status: "degraded",
    destinationPath: "/tmp/database.sqlite",
    issues: [
      { code: "DESTINATION_LOCKED" }
    ]
  };

  const notifications = [];
  const events = [];

  const healthMonitor = {
    run() {
      return report;
    }
  };

  const policy = {
    alertOnRecovery: true,
    shouldAlert(value) {
      return value.healthy === false &&
        value.issues.some(issue =>
          issue.code === "DESTINATION_LOCKED"
        );
    }
  };

  const notifier = {
    async notify(notification) {
      notifications.push(notification);
    }
  };

  const eventRecorder = {
    record(event) {
      events.push(event);
    }
  };

  const manager = new DatabaseRestoreRecoveryAlertManager({
    healthMonitor,
    policy,
    notifier,
    eventRecorder
  });

  return {
    manager,
    notifications,
    events,
    setReport(value) {
      report = value;
    }
  };
}

async function test(name, callback) {
  await callback();
  process.stdout.write(`PASS ${name}\n`);
}

await test("sends an alert for degraded recovery", async () => {
  const { manager, notifications } = fixture();

  const result = await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.alertSent, true);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].type, "recovery-degraded");
});

await test("suppresses duplicate incident alerts", async () => {
  const { manager, notifications } = fixture();

  await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  const second = await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(notifications.length, 1);
  assert.equal(second.duplicateSuppressed, true);
});

await test("records degraded incidents in the audit trail", async () => {
  const { manager, events } = fixture();

  await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(events.length, 1);
  assert.equal(
    events[0].eventType,
    "recovery-health-degraded"
  );
});

await test("sends recovery notification after health is restored", async () => {
  const {
    manager,
    notifications,
    setReport
  } = fixture();

  await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  setReport({
    healthy: true,
    status: "healthy",
    destinationPath: "/tmp/database.sqlite",
    issues: []
  });

  const result = await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.alertType, "recovery-restored");
  assert.equal(notifications.length, 2);
});

await test("does not send recovery alert when disabled", async () => {
  const {
    manager,
    notifications,
    setReport
  } = fixture();

  manager.policy.alertOnRecovery = false;

  await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  setReport({
    healthy: true,
    status: "healthy",
    destinationPath: "/tmp/database.sqlite",
    issues: []
  });

  const result = await manager.check({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(result.alertSent, false);
  assert.equal(notifications.length, 1);
});

await test("does not mark an incident active when notification fails", async () => {
  const { manager } = fixture();

  manager.notifier.notify = async () => {
    throw new Error("Notification unavailable");
  };

  await assert.rejects(
    () => manager.check({
      destinationPath: "/tmp/database.sqlite"
    }),
    /Notification unavailable/
  );

  assert.equal(manager.getActiveIncident(), null);
});

await test("requires a valid notifier", () => {
  assert.throws(
    () => new DatabaseRestoreRecoveryAlertManager({
      healthMonitor: { run() {} },
      policy: { shouldAlert() {} },
      eventRecorder: { record() {} }
    }),
    /notifier/
  );
});

process.stdout.write(
  "\nAlert manager tests passed: 7\n"
);
