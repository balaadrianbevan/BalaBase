
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT LOCK TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js";

let passed = 0;

function test(name, callback) {
  try {
    callback();
    passed += 1;
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${name}\n`);
    throw error;
  }
}

const directory = mkdtempSync(
  join(tmpdir(), "balabase-incident-lock-test-")
);

const filePath = join(directory, "incident.lock");

try {
  test("acquires an available lock", () => {
    const lock =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    const result = lock.acquire();

    assert.equal(result.acquired, true);
    assert.equal(typeof result.token, "string");

    lock.release();
  });

  test("prevents a second lock owner", () => {
    const first =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    const second =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    assert.equal(first.acquire().acquired, true);
    assert.equal(second.acquire().acquired, false);

    first.release();
  });

  test("inspects an existing lock", () => {
    const lock =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    lock.acquire();

    const result = lock.inspect();

    assert.equal(result.exists, true);
    assert.equal(result.lock.pid, process.pid);

    lock.release();
  });

  test("releases only its owned lock", () => {
    const lock =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    lock.acquire();

    assert.deepEqual(
      lock.release(),
      { released: true }
    );

    assert.equal(lock.inspect().exists, false);
  });

  test("does not release a lock owned by another token", () => {
    const lock =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    lock.acquire();

    const replacement = {
      version: 1,
      token: "different-owner",
      pid: process.pid,
      createdAt: Date.now()
    };

    writeFileSync(
      filePath,
      JSON.stringify(replacement)
    );

    const result = lock.release();

    assert.equal(result.released, false);
    assert.equal(result.reason, "ownership-mismatch");

    rmSync(filePath, { force: true });
  });

  test("assesses a recent lock as not stale", () => {
    const lock =
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      });

    lock.acquire();

    const result =
      DatabaseRestoreRecoveryIncidentLock.assessStaleLock(
        filePath,
        { minimumAgeMs: 60_000 }
      );

    assert.equal(result.exists, true);
    assert.equal(result.stale, false);

    lock.release();
  });

  test("assesses an old lock without removing it", () => {
    writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        token: "old-lock",
        pid: 999999,
        createdAt: Date.now() - 120_000
      })
    );

    const result =
      DatabaseRestoreRecoveryIncidentLock.assessStaleLock(
        filePath,
        { minimumAgeMs: 60_000 }
      );

    assert.equal(result.stale, true);
    assert.equal(result.reason,
      "age-threshold-reached-requires-manual-assessment");

    assert.equal(
      new DatabaseRestoreRecoveryIncidentLock({
        filePath
      }).inspect().exists,
      true
    );
  });

  test("reports when no lock exists", () => {
    rmSync(filePath, { force: true });

    const result =
      DatabaseRestoreRecoveryIncidentLock.assessStaleLock(
        filePath
      );

    assert.deepEqual(result, {
      exists: false,
      stale: false,
      reason: "no-lock"
    });
  });

  process.stdout.write(`\nPassed: ${passed}/8\n`);
} finally {
  rmSync(directory, {
    recursive: true,
    force: true
  });
}
