
/*
 * BALABASE DATABASE RESTORE RECOVERY HEALTH MONITOR TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryHealthMonitor
} from "./database-restore-recovery-health-monitor.js";

function createMonitor(options = {}) {
  return new DatabaseRestoreRecoveryHealthMonitor({
    historyLimit: options.historyLimit ?? 3,
    healthCheck: {
      check() {
        return options.report ?? {
          healthy: true,
          status: "healthy",
          issues: []
        };
      }
    }
  });
}

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

test("records health-check results", () => {
  const monitor = createMonitor();

  const report = monitor.run({
    destinationPath: "/tmp/database.sqlite"
  });

  assert.equal(report.healthy, true);
  assert.equal(monitor.getHistory().length, 1);
});

test("returns latest health result", () => {
  const monitor = createMonitor();

  monitor.run();

  assert.equal(monitor.getLatest().status, "healthy");
});

test("maintains a bounded history", () => {
  const monitor = createMonitor({
    historyLimit: 2
  });

  monitor.run();
  monitor.run();
  monitor.run();

  assert.equal(monitor.getHistory().length, 2);
});

test("summarizes healthy and degraded checks", () => {
  let count = 0;

  const monitor = new DatabaseRestoreRecoveryHealthMonitor({
    healthCheck: {
      check() {
        count += 1;

        return {
          healthy: count === 1,
          status: count === 1 ? "healthy" : "degraded",
          issues: []
        };
      }
    }
  });

  monitor.run();
  monitor.run();

  const summary = monitor.getSummary();

  assert.equal(summary.totalChecks, 2);
  assert.equal(summary.healthyChecks, 1);
  assert.equal(summary.degradedChecks, 1);
});

test("returns not-checked before first run", () => {
  const monitor = createMonitor();

  assert.equal(
    monitor.getSummary().latestStatus,
    "not-checked"
  );
});

test("clears stored history", () => {
  const monitor = createMonitor();

  monitor.run();
  monitor.clearHistory();

  assert.equal(monitor.getHistory().length, 0);
  assert.equal(monitor.getLatest(), null);
});

test("rejects invalid health-check output", () => {
  const monitor = new DatabaseRestoreRecoveryHealthMonitor({
    healthCheck: {
      check() {
        return {};
      }
    }
  });

  assert.throws(
    () => monitor.run(),
    /invalid report/
  );
});

process.stdout.write(
  "\nHealth monitor tests passed: 7\n"
);
