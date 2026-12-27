/*
 * BALABASE DATABASE RESTORE OPERATION LOCK TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import {
  DatabaseRestoreOperationLock
} from "./database-restore-operation-lock.js";

const root = mkdtempSync(
  join(tmpdir(), "balabase-lock-tests-")
);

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
    const destination = join(root, "database.sqlite");
    const first = new DatabaseRestoreOperationLock();
    const second = new DatabaseRestoreOperationLock();

    await test("Acquires destination lock", () => {
      const lease = first.acquire(destination);

      assert.equal(first.isLocked(destination), true);
      assert.equal(first.size, 1);

      lease.release();
    });

    await test("Rejects a second instance holding the same lock", () => {
      const lease = first.acquire(destination);

      assert.throws(
        () => second.acquire(destination),
        /Another process already holds/
      );

      lease.release();
    });

    await test("Allows different destinations to be locked", () => {
      const leaseA = first.acquire(
        join(root, "first.sqlite")
      );

      const leaseB = second.acquire(
        join(root, "second.sqlite")
      );

      assert.equal(first.size, 1);
      assert.equal(second.size, 1);

      leaseA.release();
      leaseB.release();
    });

    await test("Protects the destination across processes", () => {
      const lease = first.acquire(destination);

      const moduleUrl = pathToFileURL(
        resolve(
          "src/storage/database-restore-operation-lock.js"
        )
      ).href;

      const script = `
        import {
          DatabaseRestoreOperationLock
        } from ${JSON.stringify(moduleUrl)};

        const lock = new DatabaseRestoreOperationLock();

        try {
          lock.acquire(${JSON.stringify(destination)});
          process.stdout.write("UNEXPECTED_ACQUISITION");
          process.exitCode = 1;
        } catch (error) {
          process.stdout.write("LOCK_BLOCKED");
        }
      `;

      const child = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", script],
        { encoding: "utf8" }
      );

      assert.equal(child.status, 0);
      assert.equal(child.stdout, "LOCK_BLOCKED");

      lease.release();
    });

    await test("Requires explicit stale-lock recovery confirmation", () => {
      const target = join(root, "stale.sqlite");
      const lockPath = `${resolve(target)}.balabase-restore.lock`;

      mkdirSync(root, { recursive: true });

      writeFileSync(lockPath, JSON.stringify({
        token: "stale-test-token",
        pid: 2147483647,
        destinationPath: resolve(target),
        createdAt: new Date().toISOString()
      }));

      assert.throws(
        () => first.recoverStaleLock(target),
        /confirmation is required/
      );
    });

    await test("Inspects and recovers a dead-owner lock", () => {
      const target = join(root, "stale.sqlite");

      const inspection = first.inspect(target);

      assert.equal(inspection.locked, true);
      assert.equal(inspection.ownerAlive, false);

      assert.equal(
        first.recoverStaleLock(target, {
          confirmOwnerUnavailable: true
        }),
        true
      );

      assert.equal(first.isLocked(target), false);
    });

    await test("Does not release a lock twice", () => {
      const lease = first.acquire(
        join(root, "release-once.sqlite")
      );

      assert.equal(lease.release(), true);
      assert.equal(lease.release(), false);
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
