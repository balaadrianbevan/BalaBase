
/*
 * BALABASE FILE STORAGE QUOTA TESTS
 * Module: Project and Owner Storage Limits
 * Version: 1.1.0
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
  DEFAULT_OWNER_FILE_STORAGE_QUOTA,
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
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

function expectQuotaError(callback, expectedCode) {
  assert.throws(
    callback,
    error =>
      error instanceof FileStorageQuotaError &&
      (!expectedCode || error.code === expectedCode)
  );
}

async function runTests() {
  console.log("\nBALABASE FILE STORAGE QUOTA TESTS\n");

  await test("connects to the quota database", () => {
    assert.equal(quota.checkConnection(), true);
  });

  await test("provides default project quota configuration", () => {
    assert.equal(
      DEFAULT_FILE_STORAGE_QUOTA.maxBytes,
      100 * 1024 * 1024
    );

    assert.equal(
      DEFAULT_FILE_STORAGE_QUOTA.maxFiles,
      1000
    );
  });

  await test("provides default owner quota configuration", () => {
    assert.equal(
      DEFAULT_OWNER_FILE_STORAGE_QUOTA.maxBytes,
      1024 * 1024 * 1024
    );

    assert.equal(
      DEFAULT_OWNER_FILE_STORAGE_QUOTA.maxFiles,
      10000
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
    assert.equal(quota.watermark.read().sequence, 0);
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
    assert.ok(reservation.expiresAt);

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
    }, "STORAGE_QUOTA_EXCEEDED");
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
    }, "FILE_COUNT_QUOTA_EXCEEDED");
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
    }, "RESERVATION_NOT_FOUND");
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
    const ownerUsage = quota.getOwnerUsage("owner-6");

    assert.equal(usage.usedBytes, 0);
    assert.equal(usage.usedFiles, 0);
    assert.equal(ownerUsage.usedBytes, 0);
    assert.equal(ownerUsage.usedFiles, 0);
  });

  await test("rejects releasing more storage than is used", () => {
    expectQuotaError(() => {
      quota.releaseStorage({
        ownerId: "owner-7",
        projectId: "project-7",
        size: 100
      });
    }, "INVALID_USAGE_RELEASE");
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
    }, "QUOTA_BELOW_USAGE");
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
    }, "INVALID_ID");
  });

  await test("rejects an empty project ID", () => {
    expectQuotaError(() => {
      quota.getQuota("owner-1", "");
    }, "INVALID_ID");
  });

  await test("rejects a negative maximum byte quota", () => {
    expectQuotaError(() => {
      quota.setQuota({
        ownerId: "owner-10",
        projectId: "project-10",
        maxBytes: -1,
        maxFiles: 10
      });
    }, "INVALID_QUOTA_LIMIT");
  });

  await test("rejects a negative maximum file quota", () => {
    expectQuotaError(() => {
      quota.setQuota({
        ownerId: "owner-11",
        projectId: "project-11",
        maxBytes: 1000,
        maxFiles: -1
      });
    }, "INVALID_QUOTA_LIMIT");
  });

  await test("rejects an upload with a negative size", () => {
    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-12",
        projectId: "project-12",
        size: -1
      });
    }, "INVALID_FILE_SIZE");
  });

  await test("rejects an upload with an invalid size", () => {
    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-12",
        projectId: "project-12",
        size: NaN
      });
    }, "INVALID_FILE_SIZE");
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
    }, "RESERVATION_NOT_FOUND");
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
    }, "RESERVATION_NOT_FOUND");
  });

  await test("sets a custom owner-wide quota", () => {
    const result = quota.setOwnerQuota({
      ownerId: "owner-16",
      maxBytes: 2000,
      maxFiles: 4
    });

    assert.equal(result.maxBytes, 2000);
    assert.equal(result.maxFiles, 4);
  });

  await test("enforces owner-wide byte quota across projects", () => {
    quota.setOwnerQuota({
      ownerId: "owner-17",
      maxBytes: 1000,
      maxFiles: 10
    });

    const first = quota.reserveUpload({
      ownerId: "owner-17",
      projectId: "project-A",
      size: 700
    });

    quota.commitUpload(first.reservationId);

    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-17",
        projectId: "project-B",
        size: 400
      });
    }, "OWNER_STORAGE_QUOTA_EXCEEDED");
  });

  await test("enforces owner-wide file count across projects", () => {
    quota.setOwnerQuota({
      ownerId: "owner-18",
      maxBytes: 10000,
      maxFiles: 1
    });

    const first = quota.reserveUpload({
      ownerId: "owner-18",
      projectId: "project-A",
      size: 100
    });

    quota.commitUpload(first.reservationId);

    expectQuotaError(() => {
      quota.reserveUpload({
        ownerId: "owner-18",
        projectId: "project-B",
        size: 100
      });
    }, "OWNER_FILE_COUNT_QUOTA_EXCEEDED");
  });

  await test("reports owner-wide storage usage", () => {
    const first = quota.reserveUpload({
      ownerId: "owner-19",
      projectId: "project-A",
      size: 300
    });

    quota.commitUpload(first.reservationId);

    const second = quota.reserveUpload({
      ownerId: "owner-19",
      projectId: "project-B",
      size: 200
    });

    quota.commitUpload(second.reservationId);

    const usage = quota.getOwnerUsage("owner-19");

    assert.equal(usage.usedBytes, 500);
    assert.equal(usage.usedFiles, 2);
  });

  await test("does not allow owner quota below current usage", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-20",
      projectId: "project-20",
      size: 800
    });

    quota.commitUpload(reservation.reservationId);

    expectQuotaError(() => {
      quota.setOwnerQuota({
        ownerId: "owner-20",
        maxBytes: 500,
        maxFiles: 10
      });
    }, "QUOTA_BELOW_USAGE");
  });

  await test("releases owner-wide usage when storage is deleted", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-21",
      projectId: "project-21",
      size: 400
    });

    quota.commitUpload(reservation.reservationId);

    quota.releaseStorage({
      ownerId: "owner-21",
      projectId: "project-21",
      size: 400
    });

    const usage = quota.getOwnerUsage("owner-21");

    assert.equal(usage.usedBytes, 0);
    assert.equal(usage.usedFiles, 0);
  });

  await test("reconciles project usage and owner totals", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-22",
      projectId: "project-22",
      size: 100
    });

    quota.commitUpload(reservation.reservationId);

    const result = quota.reconcileProjectUsage({
      ownerId: "owner-22",
      projectId: "project-22",
      usedBytes: 350,
      usedFiles: 2
    });

    assert.equal(result.usedBytes, 350);
    assert.equal(result.usedFiles, 2);

    const ownerUsage = quota.getOwnerUsage("owner-22");

    assert.equal(ownerUsage.usedBytes, 350);
    assert.equal(ownerUsage.usedFiles, 2);
  });

  await test("rejects invalid reconciliation totals", () => {
    expectQuotaError(() => {
      quota.reconcileProjectUsage({
        ownerId: "owner-23",
        projectId: "project-23",
        usedBytes: -1,
        usedFiles: 0
      });
    }, "INVALID_RECONCILIATION");
  });

  await test("cleans up expired reservations and releases capacity", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-24",
      projectId: "project-24",
      size: 600
    });

    quota.database.prepare(`
      UPDATE file_upload_reservations
      SET expires_at = ?
      WHERE id = ?
    `).run(
      new Date(Date.now() - 1000).toISOString(),
      reservation.reservationId
    );

    const result = quota.cleanupExpiredReservations();

    assert.equal(result.success, true);
    assert.equal(result.expiredReservations, 1);

    const usage = quota.getUsage("owner-24", "project-24");
    const ownerUsage = quota.getOwnerUsage("owner-24");

    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
    assert.equal(ownerUsage.reservedBytes, 0);
    assert.equal(ownerUsage.reservedFiles, 0);
  });

  await test("rejects committing an expired reservation", () => {
    const reservation = quota.reserveUpload({
      ownerId: "owner-25",
      projectId: "project-25",
      size: 100
    });

    quota.database.prepare(`
      UPDATE file_upload_reservations
      SET expires_at = ?
      WHERE id = ?
    `).run(
      new Date(Date.now() - 1000).toISOString(),
      reservation.reservationId
    );

    expectQuotaError(() => {
      quota.commitUpload(reservation.reservationId);
    }, "RESERVATION_NOT_FOUND");

    const usage = quota.getUsage("owner-25", "project-25");

    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
  });

  await test("records quota writes and persists the watermark across reopen", () => {
    const before = quota.watermark.read().sequence;
    quota.setQuota({
      ownerId: "watermark-owner",
      projectId: "watermark-project",
      maxBytes: 5000,
      maxFiles: 10
    });
    assert.equal(quota.watermark.read().sequence, before + 1);

    const reservation = quota.reserveUpload({
      ownerId: "watermark-owner",
      projectId: "watermark-project",
      size: 250
    });
    assert.equal(quota.watermark.read().sequence, before + 2);

    quota.commitUpload(reservation.reservationId);
    assert.equal(quota.watermark.read().sequence, before + 3);

    quota.releaseStorage({
      ownerId: "watermark-owner",
      projectId: "watermark-project",
      size: 250
    });
    assert.equal(quota.watermark.read().sequence, before + 4);

    const unchanged = quota.watermark.read().sequence;
    quota.cleanupExpiredReservations();
    assert.equal(quota.watermark.read().sequence, unchanged);

    const reopened = new BalaBaseFileStorageQuota({ databasePath });
    assert.equal(reopened.watermark.read().sequence, unchanged);
    reopened.close();
  });

  await test("rolls back quota mutations when watermark recording fails", () => {
    const before = quota.getQuota("watermark-rollback-owner", "project-1");
    quota.database.exec(`
      CREATE TRIGGER reject_watermark_update
      BEFORE UPDATE ON balabase_recovery_watermark
      BEGIN
        SELECT RAISE(ABORT, 'watermark unavailable');
      END;
    `);
    assert.throws(() => quota.setQuota({
      ownerId: "watermark-rollback-owner",
      projectId: "project-1",
      maxBytes: 7777,
      maxFiles: 77
    }), /watermark unavailable/);
    assert.deepEqual(
      quota.getQuota("watermark-rollback-owner", "project-1"),
      before
    );
    quota.database.exec("DROP TRIGGER reject_watermark_update");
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
