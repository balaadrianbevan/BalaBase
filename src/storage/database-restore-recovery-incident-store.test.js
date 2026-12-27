
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT STORE TESTS
 * Version: 1.0.0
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

const directory = mkdtempSync(
  join(tmpdir(), "balabase-incident-store-")
);

const filePath = join(directory, "incidents.json");
let storeCounter = 0;

function createStore(options = {}) {
  const {
    filePath: targetPath = join(
      directory,
      `incidents-${++storeCounter}.json`
    ),
    ...storeOptions
  } = options;

  return new DatabaseRestoreRecoveryIncidentStore({
    filePath: targetPath,
    ...storeOptions
  });
}

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

try {
  test("starts with empty incident history", () => {
    const store = createStore();

    assert.equal(store.list().length, 0);
    assert.equal(store.getActiveIncident(), null);
  });

  test("persists an active incident", () => {
    const store = createStore({ filePath });

    store.activate({
      incidentKey: "DESTINATION_LOCKED",
      issueCodes: ["DESTINATION_LOCKED"],
      destinationPath: "/tmp/database.sqlite"
    });

    const reopened = createStore({ filePath });

    assert.equal(
      reopened.getActiveIncident().incidentKey,
      "DESTINATION_LOCKED"
    );
  });

  test("does not duplicate the same active incident", () => {
    const store = createStore();

    const first = store.activate({
      incidentKey: "AUDIT_INTEGRITY_FAILED"
    });

    const second = store.activate({
      incidentKey: "AUDIT_INTEGRITY_FAILED"
    });

    assert.equal(first.incidentId, second.incidentId);
    assert.equal(store.list().length, 1);
  });

  test("rejects a different active incident", () => {
    const store = createStore();

    store.activate({
      incidentKey: "DESTINATION_LOCKED"
    });

    assert.throws(
      () => store.activate({
        incidentKey: "AUDIT_INTEGRITY_FAILED"
      }),
      /already active/
    );
  });

  test("resolves an active incident", () => {
    const store = createStore();

    store.activate({
      incidentKey: "DESTINATION_LOCKED"
    });

    const resolved = store.resolve({
      incidentKey: "DESTINATION_LOCKED"
    });

    assert.equal(resolved.status, "resolved");
    assert.equal(store.getActiveIncident(), null);
  });

  test("rejects mismatched resolution keys", () => {
    const store = createStore();

    store.activate({
      incidentKey: "DESTINATION_LOCKED"
    });

    assert.throws(
      () => store.resolve({
        incidentKey: "WRONG_KEY"
      }),
      /does not match/
    );
  });

  test("limits retained incident history", () => {
    const store = createStore({
      historyLimit: 2
    });

    store.activate({ incidentKey: "INCIDENT_A" });
    store.resolve();

    store.activate({ incidentKey: "INCIDENT_B" });
    store.resolve();

    store.activate({ incidentKey: "INCIDENT_C" });
    store.resolve();

    assert.equal(store.list().length, 2);
    assert.equal(
      store.list()[1].incidentKey,
      "INCIDENT_C"
    );
  });

  process.stdout.write(
    "\nIncident store tests passed: 7\n"
  );
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
