
/*
 * BALABASE FILE STORAGE QUOTA TESTS
 * Module: Project Storage Limit Verification
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtemp,
  rm
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BalaBaseFileStorageQuota,
  FileStorageQuotaError,
  DEFAULT_FILE_STORAGE_QUOTA
} from "./file-storage-quota.js";

const directory = await mkdtemp(
  join(tmpdir(), "balabase-quota-test-")
);

const quota = new BalaBaseFileStorageQuota({
  databasePath: join(directory, "quotas.sqlite"),
  defaultMaxBytes: 1000,
  defaultMaxFiles: 3
});

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

function expectQuotaError(callback, code) {
  assert.throws(callback, error => {
    assert.ok(error instanceof FileStorageQuotaError);
    assert.equal(error.code, code);
    return true;
  });
}

try {
  test("Connect to quota database", () => {
    assert.equal(quota.checkConnection().connected, true);
  });

  test("Define safe default quotas", () => {
    assert.equal(DEFAULT_FILE_STORAGE_QUOTA.maxBytes, 104857600);
    assert.equal(DEFAULT_FILE_STORAGE_QUOTA.maxFiles, 1000);
  });

  test("Use configured project defaults", () => {
    const result = quota.getQuota("owner-1", "project-1");
    assert.equal(result.maxBytes, 1000);
    assert.equal(result.maxFiles, 3);
  });

  test("Start with zero storage usage", () => {
    const result = quota.getUsage("owner-1", "project-1");
    assert.equal(result.usedBytes, 0);
    assert.equal(result.usedFiles, 0);
    assert.equal(result.reservedBytes, 0);
    assert.equal(result.reservedFiles, 0);
  });

  test("Set a custom project quota", () => {
    const result = quota.setQuota({
      ownerId: "owner-1",
      projectId: "project-2",
      maxBytes: 5000,
      maxFiles: 5
    });

    assert.equal(result.maxBytes, 5000);
    assert.equal(result.maxFiles, 5);
  });

  test("Persist custom project quota", () => {
    const result = quota.getQuota("owner-1", "project-2");
    assert.equal(result.maxBytes, 5000);
    assert.equal(result.maxFiles, 5);
  });

  test("Reserve storage before upload", () => {
    const result = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-1",
      size: 200
    });

    assert.ok(result.reservationId);
    assert.equal(result.success, true);

    const usage = quota.getUsage("owner-1", "project-1");
    assert.equal(usage.reservedBytes, 200);
    assert.equal(usage.reservedFiles, 1);
    assert.equal(usage.availableBytes, 800);
    assert.equal(usage.availableFiles, 2);
  });

  test("Commit an upload reservation", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-1",
      size: 100
    });

    const result = quota.commitUpload(
      reservation.reservationId
    );

    assert.equal(result.success, true);

    const usage = quota.getUsage("owner-1", "project-1");
    assert.equal(usage.usedBytes, 100);
    assert.equal(usage.usedFiles, 1);
    assert.equal(usage.reservedBytes, 200);
    assert.equal(usage.reservedFiles, 1);
  });

  test("Reject upload exceeding byte quota", () => {
    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-1",
        projectId: "project-1",
        size: 1000
      });
    }, "STORAGE_QUOTA_EXCEEDED");
  });

  test("Reject upload exceeding file count quota", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-1",
      size: 100
    });

    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-1",
        projectId: "project-1",
        size: 10
      });
    }, "FILE_COUNT_QUOTA_EXCEEDED");

    quota.cancelUpload(reservation.reservationId);
  });

  test("Cancel a reservation and restore available capacity", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-1",
      size: 150
    });

    assert.equal(
      quota.cancelUpload(reservation.reservationId).success,
      true
    );

    const usage = quota.getUsage("owner-1", "project-1");
    assert.equal(usage.reservedBytes, 200);
    assert.equal(usage.reservedFiles, 1);
  });

  test("Reject committing a missing reservation", () => {
    expectQuotaError(() => {
      quota.commitUpload("missing-reservation");
    }, "RESERVATION_NOT_FOUND");
  });

  test("Reject invalid reservation identifiers", () => {
    assert.throws(() => quota.commitUpload(""));
  });

  test("Release storage after file deletion", () => {
    const result = quota.releaseStorage({
      ownerId: "owner-1",
      projectId: "project-1",
      size: 100
    });

    assert.equal(result.success, true);
    assert.equal(result.releasedBytes, 100);

    const usage = quota.getUsage("owner-1", "project-1");
    assert.equal(usage.usedBytes, 0);
    assert.equal(usage.usedFiles, 0);
  });

  test("Reject releasing more storage than is used", () => {
    expectQuotaError(() => {
      quota.releaseStorage({
        ownerId: "owner-1",
        projectId: "project-1",
        size: 1
      });
    }, "INVALID_USAGE_RELEASE");
  });

  test("Reject lowering quota below current usage", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-2",
      size: 100
    });

    quota.commitUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.setQuota({
        ownerId: "owner-1",
        projectId: "project-2",
        maxBytes: 50,
        maxFiles: 1
      });
    }, "QUOTA_BELOW_USAGE");
  });

  test("Keep different projects isolated", () => {
    const first = quota.getUsage("owner-1", "project-1");
    const second = quota.getUsage("owner-1", "project-2");

    assert.equal(first.usedBytes, 0);
    assert.equal(second.usedBytes, 100);
  });

  test("Keep different owners isolated", () => {
    const result = quota.getUsage("owner-2", "project-1");

    assert.equal(result.usedBytes, 0);
    assert.equal(result.usedFiles, 0);
  });

  test("Reject invalid project identifiers", () => {
    assert.throws(() => {
      quota.getUsage("owner-1", "");
    });
  });

  test("Reject invalid quota values", () => {
    assert.throws(() => {
      quota.setQuota({
        ownerId: "owner-1",
        projectId: "project-3",
        maxBytes: -1,
        maxFiles: 2
      });
    });
  });

  test("Reject invalid upload sizes", () => {
    assert.throws(() => {
      quota.reserveUpload({
        ownerId: "owner-1",
        projectId: "project-1",
        size: 0
      });
    });
  });

  test("Keep reservations separate between projects", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-3",
      size: 50
    });

    assert.equal(
      quota.getUsage("owner-1", "project-1").reservedBytes,
      200
    );

    assert.equal(
      quota.getUsage("owner-1", "project-3").reservedBytes,
      50
    );

    quota.cancelUpload(reservation.reservationId);
  });

  test("Reject duplicate reservation completion", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-1",
      projectId: "project-3",
      size: 25
    });

    quota.commitUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.commitUpload(reservation.reservationId);
    }, "RESERVATION_NOT_FOUND");
  });

} catch (error) {
  console.error("UNEXPECTED QUOTA TEST ERROR:");
  console.error(error);
  failed++;
} finally {
  quota.close();

  await rm(directory, {
    recursive: true,
    force: true
  });
}

console.log("\n==================================");
console.log("BALABASE FILE STORAGE QUOTA TESTS");
console.log("==================================");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log("==================================");

if (failed > 0) {
  process.exitCode = 1;
  console.error("SOME QUOTA TESTS FAILED");
} else {
  console.log("ALL QUOTA TESTS PASSED");
}
