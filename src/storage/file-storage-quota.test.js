
/*
 * BALABASE FILE STORAGE QUOTA TESTS
 * Module: Project Storage Limits and Usage Tracking
 * Version: 1.0.0
 * Created: 16 December 2026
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
  assert.throws(callback, error =>
    error instanceof FileStorageQuotaError
  );
}

function expectQuotaErrorAsync(callback) {
  return assert.rejects(callback, error =>
    error instanceof FileStorageQuotaError
  );
}

async function runTests() {
  console.log("\nBALABASE FILE STORAGE QUOTA TESTS\n");

  await test("connects to the quota database", () => {
    assert.equal(quota.checkConnection(), true);
  });

  await test("provides the default quota configuration", () => {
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

    assert.equal(usage.used_bytes, 0);
    assert.equal(usage.used_files, 0);
    assert.equal(usage.reserved_bytes, 0);
    assert.equal(usage.reserved_files, 0);
  });

  await test("sets a custom project quota", () => {
    const result = quota.setQuota("owner-1", "project-1", {
      maxBytes: 5000,
      maxFiles: 5
    });

    assert.equal(result.maxBytes, 5000);
    assert.equal(result.maxFiles, 5);
  });

  await test("reserves storage for an upload", () => {
    const reservation = quota.reserveUpload(
      "owner-1",
      "project-1",
      1000
    );

    assert.ok(reservation.id);

    const usage = quota.getUsage("owner-1", "project-1");

    assert.equal(usage.reserved_bytes, 1000);
    assert.equal(usage.reserved_files, 1);
  });

  await test("commits an upload reservation", () => {
    const reservation = quota.reserveUpload(
      "owner-1",
      "project-1",
      500
    );

    quota.commitUpload(reservation.id);

    const usage = quota.getUsage("owner-1", "project-1");

    assert.equal(usage.used_bytes, 500);
    assert.equal(usage.used_files, 1);
    assert.equal(usage.reserved_bytes, 0);
    assert.equal(usage.reserved_files, 0);
  });

  await test("rejects an upload exceeding the byte quota", () => {
    quota.setQuota("owner-1", "project-1", {
      maxBytes: 1000,
      maxFiles: 10
    });

    expectQuotaError(() => {
      quota.reserveUpload("owner-1", "project-1", 2000);
    });
  });

  await test("rejects an upload exceeding the file count quota", () => {
    quota.setQuota("owner-2", "project-2", {
      maxBytes: 10000,
      maxFiles: 1
    });

    const reservation = quota.reserveUpload(
      "owner-2",
      "project-2",
      100
    );

    quota.commitUpload(reservation.id);

    expectQuotaError(() => {
      quota.reserveUpload("owner-2", "project-2", 100);
    });
  });

  await test("cancels an upload reservation", () => {
    const reservation = quota.reserveUpload(
      "owner-3",
      "project-3",
      300
    );

    quota.cancelUpload(reservation.id);

    const usage = quota.getUsage("owner-3", "project-3");

    assert.equal(usage.reserved_bytes, 0);
    assert.equal(usage.reserved_files, 0);
    assert.equal(usage.used_bytes, 0);
  });

  await test("rejects cancellation of a missing reservation", () => {
    expectQuotaError(() => {
      quota.cancelUpload("missing-reservation");
    });
  });

  await test("releases storage after file deletion", () => {
    quota.setQuota("owner-4", "project-4", {
      maxBytes: 10000,
      maxFiles: 10
    });

    const reservation = quota.reserveUpload(
      "owner-4",
      "project-4",
      700
    );

    quota.commitUpload(reservation.id);

    quota.releaseStorage("owner-4", "project-4", 700);

    const usage = quota.getUsage("owner-4", "project-4");

    assert.equal(usage.used_bytes, 0);
    assert.equal(usage.used_files, 0);
  });

  await test("rejects releasing more storage than is used", () => {
    expectQuotaError(() => {
      quota.releaseStorage("owner-5", "project-5", 100);
    });
  });

  await test("does not allow a quota below current usage", () => {
    const reservation = quota.reserveUpload(
      "owner-6",
      "project-6",
      800
    );

    quota.commitUpload(reservation.id);

    expectQuotaError(() => {
      quota.setQuota("owner-6", "project-6", {
        maxBytes: 500,
        maxFiles: 10
      });
    });
  });

  await test("keeps usage separate between projects", () => {
    const reservation = quota.reserveUpload(
      "owner-7",
      "project-A",
      250
    );

    quota.commitUpload(reservation.id);

    const first = quota.getUsage("owner-7", "project-A");
    const second = quota.getUsage("owner-7", "project-B");

    assert.equal(first.used_bytes, 250);
    assert.equal(second.used_bytes, 0);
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
      quota.setQuota("owner-8", "project-8", {
        maxBytes: -1,
        maxFiles: 10
      });
    });
  });

  await test("rejects a negative maximum file quota", () => {
    expectQuotaError(() => {
      quota.setQuota("owner-9", "project-9", {
        maxBytes: 1000,
        maxFiles: -1
      });
    });
  });

  await test("rejects an upload with a negative size", () => {
    expectQuotaError(() => {
      quota.reserveUpload("owner-10", "project-10", -1);
    });
  });

  await test("rejects an upload with an invalid size", () => {
    expectQuotaError(() => {
      quota.reserveUpload("owner-10", "project-10", NaN);
    });
  });

  await test("tracks multiple independent reservations", () => {
    quota.setQuota("owner-11", "project-11", {
      maxBytes: 5000,
      maxFiles: 5
    });

    const first = quota.reserveUpload(
      "owner-11",
      "project-11",
      500
    );

    const second = quota.reserveUpload(
      "owner-11",
      "project-11",
      700
    );

    let usage = quota.getUsage("owner-11", "project-11");

    assert.equal(usage.reserved_bytes, 1200);
    assert.equal(usage.reserved_files, 2);

    quota.commitUpload(first.id);
    quota.cancelUpload(second.id);

    usage = quota.getUsage("owner-11", "project-11");

    assert.equal(usage.used_bytes, 500);
    assert.equal(usage.used_files, 1);
    assert.equal(usage.reserved_bytes, 0);
    assert.equal(usage.reserved_files, 0);
  });

  await test("does not allow a reservation to be committed twice", () => {
    const reservation = quota.reserveUpload(
      "owner-12",
      "project-12",
      100
    );

    quota.commitUpload(reservation.id);

    expectQuotaError(() => {
      quota.commitUpload(reservation.id);
    });
  });

  await test("does not allow a reservation to be cancelled twice", () => {
    const reservation = quota.reserveUpload(
      "owner-13",
      "project-13",
      100
    );

    quota.cancelUpload(reservation.id);

    expectQuotaError(() => {
      quota.cancelUpload(reservation.id);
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
