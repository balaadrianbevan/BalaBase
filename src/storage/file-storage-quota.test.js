
/*
 * BALABASE FILE STORAGE QUOTA TESTS
 * Module: Project Storage Limits and Usage Tracking
 * Version: 1.0.2
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BalaBaseFileStorageQuota,
  DEFAULT_FILE_STORAGE_QUOTA,
  FileStorageQuotaError
} from "./file-storage-quota.js";

const testDirectory = mkdtempSync(
  join(tmpdir(), "balabase-quota-test-")
);

const databasePath = join(testDirectory, "quota.sqlite");

const quota = new BalaBaseFileStorageQuota({
  databasePath
});

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(error);
  }
}

function expectQuotaError(callback) {
  assert.throws(
    callback,
    error => error instanceof FileStorageQuotaError
  );
}

async function runTests() {
  console.log("\nBALABASE FILE STORAGE QUOTA TESTS\n");

  await test("connects to the quota database", () => {
    assert.equal(quota.checkConnection(), true);
  });

  await test("provides default quota configuration", () => {
    assert.equal(
      DEFAULT_FILE_STORAGE_QUOTA.maxBytes,
      100 * 1024 * 1024
    );

    assert.equal(
      DEFAULT_FILE_STORAGE_QUOTA.maxFiles,
      1000
    );
  });

  await test("creates default project quota", () => {
    const result = quota.getQuota("owner-1", "project-1");

    assert.equal(
      result.maxBytes,
      DEFAULT_FILE_STORAGE_QUOTA.maxBytes
    );

    assert.equal(
      result.maxFiles,
      DEFAULT_FILE_STORAGE_QUOTA.maxFiles
    );
  });

  await test("starts project usage at zero", () => {
    const usage = quota.getUsage("owner-1", "project-1");

    assert.equal(usage.usedBytes, 0);
    assert.equal(usage.usedFiles, 0);
    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
  });

  await test("sets a custom project quota", () => {
    const result = quota.setQuota({
      ownerId: "owner-1",
      projectId: "project-1",
      maxBytes: 5000,
      maxFiles: 5
    });

    assert.equal(result.maxBytes, 5000);
    assert.equal(result.maxFiles, 5);
  });

  await test("reserves storage for an upload", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-1",
      size: 1000
    });

    assert.ok(reservation.reservationId);

    const usage = quota.getUsage("owner-1", "project-1");

    assert.equal(usage.reservedBytes, 1000);
    assert.equal(usage.reservedFiles, 1);

    quota.cancelUpload(reservation.reservationId);
  });

  await test("commits an upload reservation", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-2",
      projectId: "project-2",
      size: 500
    });

    quota.commitUpload(reservation.reservationId);

    const usage = quota.getUsage("owner-2", "project-2");

    assert.equal(usage.usedBytes, 500);
    assert.equal(usage.usedFiles, 1);
    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
  });

  await test("rejects an upload exceeding the byte quota", () => {
    quota.setQuota({
      ownerId: "owner-3",
      projectId: "project-3",
      maxBytes: 1000,
      maxFiles: 10
    });

    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-3",
        projectId: "project-3",
        size: 2000
      });
    });
  });

  await test("rejects an upload exceeding the file count quota", () => {
    quota.setQuota({
      ownerId: "owner-4",
      projectId: "project-4",
      maxBytes: 10000,
      maxFiles: 1
    });

    const reservation = quota.reserveUpload({
      ownerId: "owner-4",
      projectId: "project-4",
      size: 100
    });

    quota.commitUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-4",
        projectId: "project-4",
        size: 100
      });
    });
  });

  await test("cancels an upload reservation", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-5",
      projectId: "project-5",
      size: 300
    });

    quota.cancelUpload(reservation.reservationId);

    const usage = quota.getUsage("owner-5", "project-5");

    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
    assert.equal(usage.usedBytes, 0);
  });

  await test("rejects cancellation of a missing reservation", () => {
    expectQuotaError(() => {
      quota.cancelUpload("missing-reservation");
    });
  });

  await test("releases storage after file deletion", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-6",
      projectId: "project-6",
      size: 700
    });

    quota.commitUpload(reservation.reservationId);

    quota.releaseStorage({
      ownerId: "owner-6",
      projectId: "project-6",
      size: 700
    });

    const usage = quota.getUsage("owner-6", "project-6");

    assert.equal(usage.usedBytes, 0);
    assert.equal(usage.usedFiles, 0);
  });

  await test("rejects releasing more storage than is used", () => {
    expectQuotaError(() => {
      quota.releaseStorage({
        ownerId: "owner-7",
        projectId: "project-7",
        size: 100
      });
    });
  });

  await test("does not allow a quota below current usage", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-8",
      projectId: "project-8",
      size: 800
    });

    quota.commitUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.setQuota({
        ownerId: "owner-8",
        projectId: "project-8",
        maxBytes: 500,
        maxFiles: 10
      });
    });
  });

  await test("keeps usage separate between projects", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-9",
      projectId: "project-A",
      size: 250
    });

    quota.commitUpload(reservation.reservationId);

    const first = quota.getUsage("owner-9", "project-A");
    const second = quota.getUsage("owner-9", "project-B");

    assert.equal(first.usedBytes, 250);
    assert.equal(second.usedBytes, 0);
  });

  await test("rejects an empty owner ID", () => {
    expectQuotaError(() => {
      quota.getQuota("", "project-1");
    });
  });

  await test("rejects an empty project ID", () => {
    expectQuotaError(() => {
      quota.getQuota("owner-1", "");
    });
  });

  await test("rejects a negative maximum byte quota", () => {
    expectQuotaError(() => {
      quota.setQuota({
        ownerId: "owner-10",
        projectId: "project-10",
        maxBytes: -1,
        maxFiles: 10
      });
    });
  });

  await test("rejects a negative maximum file quota", () => {
    expectQuotaError(() => {
      quota.setQuota({
        ownerId: "owner-11",
        projectId: "project-11",
        maxBytes: 1000,
        maxFiles: -1
      });
    });
  });

  await test("rejects an upload with a negative size", () => {
    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-12",
        projectId: "project-12",
        size: -1
      });
    });
  });

  await test("rejects an upload with an invalid size", () => {
    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-12",
        projectId: "project-12",
        size: NaN
      });
    });
  });

  await test("tracks multiple independent reservations", () => {
    quota.setQuota({
      ownerId: "owner-13",
      projectId: "project-13",
      maxBytes: 5000,
      maxFiles: 5
    });

    const first = quota.reserveUpload({
      ownerId: "owner-13",
      projectId: "project-13",
      size: 500
    });

    const second = quota.reserveUpload({
      ownerId: "owner-13",
      projectId: "project-13",
      size: 700
    });

    let usage = quota.getUsage("owner-13", "project-13");

    assert.equal(usage.reservedBytes, 1200);
    assert.equal(usage.reservedFiles, 2);

    quota.commitUpload(first.reservationId);
    quota.cancelUpload(second.reservationId);

    usage = quota.getUsage("owner-13", "project-13");

    assert.equal(usage.usedBytes, 500);
    assert.equal(usage.usedFiles, 1);
    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
  });

  await test("does not allow a reservation to be committed twice", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-14",
      projectId: "project-14",
      size: 100
    });

    quota.commitUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.commitUpload(reservation.reservationId);
    });
  });

  await test("does not allow a reservation to be cancelled twice", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-15",
      projectId: "project-15",
      size: 100
    });

    quota.cancelUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.cancelUpload(reservation.reservationId);
    });
  });

  console.log("\n--------------------------------");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log("--------------------------------\n");

  quota.close();

  rmSync(testDirectory, {
    recursive: true,
    force: true
  });

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL FILE STORAGE QUOTA TESTS PASSED");
  }
}

runTests().catch(error => {
  console.error("Quota test runner failed:", error);

  try {
    quota.close();
  } catch {}

  rmSync(testDirectory, {
    recursive: true,
    force: true
  });

  process.exitCode = 1;
});
