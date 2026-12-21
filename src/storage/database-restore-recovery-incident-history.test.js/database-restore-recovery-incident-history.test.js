
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT HISTORY TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  DatabaseRestoreRecoveryIncidentHistory
} from "./database-restore-recovery-incident-history.js";

function fixture() {
  const incidents = [
    {
      incidentId: "1",
      incidentKey: "DESTINATION_LOCKED",
      status: "resolved",
      issueCodes: ["DESTINATION_LOCKED"]
    },
    {
      incidentId: "2",
      incidentKey: "AUDIT_INTEGRITY_FAILED",
      status: "active",
      issueCodes: ["AUDIT_INTEGRITY_FAILED"]
    },
    {
      incidentId: "3",
      incidentKey: "JOURNAL_CHECK_FAILED",
      status: "resolved",
      issueCodes: ["JOURNAL_CHECK_FAILED"]
    }
  ];

  return new DatabaseRestoreRecoveryIncidentHistory({
    incidentStore: {
      list() {
        return incidents;
      }
    }
  });
}

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

test("lists incidents newest first", () => {
  const history = fixture();

  const result = history.list();

  assert.equal(result[0].incidentId, "3");
  assert.equal(result[2].incidentId, "1");
});

test("filters active incidents", () => {
  const history = fixture();

  const result = history.list({
    status: "active"
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].incidentId, "2");
});

test("filters resolved incidents", () => {
  const history = fixture();

  const result = history.list({
    status: "resolved"
  });

  assert.equal(result.length, 2);
});

test("limits returned history", () => {
  const history = fixture();

  assert.equal(
    history.list({ limit: 2 }).length,
    2
  );
});

test("summarizes incident counts", () => {
  const history = fixture();

  assert.deepEqual(history.getSummary(), {
    total: 3,
    active: 1,
    resolved: 2
  });
});

test("rejects invalid status filters", () => {
  const history = fixture();

  assert.throws(
    () => history.list({ status: "unknown" }),
    /status/
  );
});

process.stdout.write(
  "\nIncident history tests passed: 6\n"
);
