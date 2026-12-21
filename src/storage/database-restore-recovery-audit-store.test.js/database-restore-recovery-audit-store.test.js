
/*
 * BALABASE DATABASE RESTORE RECOVERY AUDIT STORE TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryAuditStore
} from "./database-restore-recovery-audit-store.js";

const directory = mkdtempSync(
  join(tmpdir(), "balabase-restore-audit-")
);

const filePath = join(directory, "audit.jsonl");

function test(name, callback) {
  callback();
  process.stdout.write(`PASS ${name}\n`);
}

try {
  const store = new DatabaseRestoreRecoveryAuditStore({
    filePath
  });

  test("starts with an empty valid audit store", () => {
    const result = store.verify();

    assert.equal(result.valid, true);
    assert.equal(result.records, 0);
  });

  test("appends a valid audit record", () => {
    const record = store.append({
      eventType: "restore-verification",
      operationId: "operation-1",
      outcome: "verified"
    });

    assert.equal(record.operationId, "operation-1");
    assert.match(record.hash, /^[a-f0-9]{64}$/);
  });

  test("verifies the hash chain", () => {
    const result = store.verify();

    assert.equal(result.valid, true);
    assert.equal(result.records, 1);
  });

  test("lists persisted records", () => {
    assert.equal(store.list().length, 1);
  });

  test("links subsequent records to previous hashes", () => {
    const first = store.list()[0];

    const second = store.append({
      eventType: "restore-reconciliation",
      operationId: "operation-1",
      outcome: "completed"
    });

    assert.equal(second.previousHash, first.hash);
    assert.equal(store.verify().valid, true);
  });

  test("rejects missing operation identifiers", () => {
    assert.throws(
      () => store.append({
        eventType: "restore",
        outcome: "failed"
      }),
      /operationId/
    );
  });

  test("rejects missing event types", () => {
    assert.throws(
      () => store.append({
        operationId: "operation-2",
        outcome: "failed"
      }),
      /eventType/
    );
  });

  test("detects modified audit records", () => {
    const records = store.list();
    records[0].outcome = "modified";

    writeFileSync(
      filePath,
      records.map(record => JSON.stringify(record)).join("\n") + "\n"
    );

    assert.equal(store.verify().valid, false);

    assert.throws(
      () => store.append({
        eventType: "new-event",
        operationId: "operation-3",
        outcome: "success"
      }),
      /integrity failure/
    );
  });

  process.stdout.write(
    "\nAudit store tests passed: 8\n"
  );
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
