/*
 * BALABASE DATABASE RESTORE OPERATION JOURNAL TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  appendFileSync,
  readFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreOperationJournal
} from "./database-restore-operation-journal.js";

const root = mkdtempSync(
  join(tmpdir(), "balabase-journal-tests-")
);

const filePath = join(root, "operations.jsonl");

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    process.stdout.write(`PASS: ${name}\n`);
  } catch (error) {
    failed++;
    process.stderr.write(`FAIL: ${name}\n`);
    process.stderr.write(`${error.stack}\n`);
  }
}

async function run() {
  try {
    const journal = new DatabaseRestoreOperationJournal({
      filePath
    });

    await test("Starts a restore operation", () => {
      const record = journal.append("started", {
        destinationPath: join(root, "database.sqlite"),
        backupPath: join(root, "backup.sqlite")
      });

      assert.equal(record.state, "started");
      assert.ok(record.operationId);
    });

    const operationId = journal.list()[0].operationId;

    await test("Records successful completion", () => {
      const record = journal.append("succeeded", {
        operationId
      });

      assert.equal(record.state, "succeeded");
    });

    await test("Rejects duplicate operation start", () => {
      assert.throws(
        () => journal.append("started", {
          operationId
        }),
        /already been started/
      );
    });

    await test("Rejects a second terminal state", () => {
      assert.throws(
        () => journal.append("failed", {
          operationId,
          error: "late failure"
        }),
        /started and unfinished/
      );
    });

    await test("Reloads durable records", () => {
      const reopened = new DatabaseRestoreOperationJournal({
        filePath
      });

      assert.equal(reopened.list().length, 2);
      assert.equal(
        reopened.list()[1].state,
        "succeeded"
      );
    });

    await test("Detects an incomplete operation", () => {
      const pending = journal.append("started", {
        destinationPath: join(root, "pending.sqlite")
      });

      const incomplete = journal.getIncompleteOperations();

      assert.ok(
        incomplete.some(
          item => item.operationId === pending.operationId
        )
      );
    });

    await test("Repairs an incomplete final journal line", () => {
      appendFileSync(filePath, '{"sequence":');

      const repaired = new DatabaseRestoreOperationJournal({
        filePath
      });

      const content = readFileSync(filePath, "utf8");

      assert.equal(content.endsWith("\n"), true);
      assert.equal(repaired.list().length, 3);
    });

    await test("Continues appending after tail repair", () => {
      const repaired = new DatabaseRestoreOperationJournal({
        filePath
      });

      const pending = repaired.getIncompleteOperations()[0];

      repaired.append("failed", {
        operationId: pending.operationId,
        error: "Recovered test failure"
      });

      assert.equal(
        repaired.getIncompleteOperations().length,
        0
      );
    });

    await test("Persists and validates trusted authorization references", () => {
      const authorizationPath = join(
        root,
        "authorization-operations.jsonl"
      );
      const authorizedJournal = new DatabaseRestoreOperationJournal({
        filePath: authorizationPath
      });

      const record = authorizedJournal.append("started", {
        destinationPath: join(root, "authorized.sqlite"),
        authorizationId: "authorization-reference-1"
      });

      assert.equal(
        record.authorizationId,
        "authorization-reference-1"
      );

      const reopened = new DatabaseRestoreOperationJournal({
        filePath: authorizationPath
      });

      assert.equal(
        reopened.list()[0].authorizationId,
        "authorization-reference-1"
      );

      assert.throws(
        () => authorizedJournal.append("started", {
          authorizationId: " "
        }),
        /Invalid restore authorization reference/
      );
    });

    await test("Rejects malformed complete journal records", () => {
      const corruptPath = join(root, "corrupt.jsonl");

      appendFileSync(
        corruptPath,
        '{"invalid":true}\n'
      );

      assert.throws(
        () => new DatabaseRestoreOperationJournal({
          filePath: corruptPath
        }),
        /Invalid restore journal record/
      );
    });

  } finally {
    rmSync(root, {
      recursive: true,
      force: true
    });
  }

  process.stdout.write("\n");
  process.stdout.write(`PASSED: ${passed}\n`);
  process.stdout.write(`FAILED: ${failed}\n`);
  process.stdout.write(`TOTAL: ${passed + failed}\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await run();
