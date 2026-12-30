/*
 * BALABASE BACKUP HEALTH MONITOR TESTS
 * Version: 1.0.0
 *
 * Tests backup health, missing backups,
 * integrity failures and backup freshness.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

import {
  DatabaseBackupHealthMonitor
} from "./database-backup-health-monitor.js";

let temporaryDirectory;
let backupPath;
let verification;

async function createBackup() {
  backupPath = join(
    temporaryDirectory,
    "health-test.sqlite"
  );

  const database = new DatabaseSync(backupPath);

  try {
    database.exec(`
      CREATE TABLE database_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );

      CREATE TABLE database_records (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        data TEXT NOT NULL
      );
    `);
  } finally {
    database.close();
  }

  verification = await verifySQLiteBackup(backupPath);
}

function createManifest(entries) {
  return {
    listBackups() {
      return entries;
    }
  };
}

test.beforeEach(async () => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-health-test-")
  );

  await createBackup();
});

test.afterEach(() => {
  rmSync(
    temporaryDirectory,
    {
      recursive: true,
      force: true
    }
  );
});

test(
  "reports a verified recent backup as healthy",
  async () => {
    const now = new Date(
      "2026-12-19T12:00:00.000Z"
    );

    const monitor = new DatabaseBackupHealthMonitor({
      manifest: createManifest([
        {
          id: "backup-1",
          backupPath,
          sha256: verification.sha256,
          createdAt: "2026-12-19T11:00:00.000Z"
        }
      ]),
      clock: () => now
    });

    const result = await monitor.inspect();

    assert.equal(result.status, "healthy");
    assert.equal(result.backupCount, 1);
    assert.equal(result.verifiedCount, 1);
    assert.equal(result.failedCount, 0);
    assert.equal(result.checks[0].hashMatches, true);
  }
);

test("marks recorded remote backups unverified when no remote verifier is configured", async () => {
  const monitor = new DatabaseBackupHealthMonitor({
    manifest: createManifest([{
      id: "remote-unverified", backupPath,
      sha256: verification.sha256,
      sizeBytes: verification.sizeBytes,
      createdAt: "2026-12-19T11:00:00.000Z",
      remoteBackup: {
        objectKey: "balabase/database-backups/remote-unverified.sqlite",
        sha256: verification.sha256, sizeBytes: verification.sizeBytes,
        verifiedAt: "2026-12-19T11:30:00.000Z"
      }
    }]),
    clock: () => new Date("2026-12-19T12:00:00.000Z")
  });
  const result = await monitor.inspect();
  assert.equal(result.status, "degraded");
  assert.equal(result.checks[0].remoteBackupStatus, "unverified");
});

test("treats missing remote copies as critical when remote backup is required", async () => {
  const monitor = new DatabaseBackupHealthMonitor({
    manifest: createManifest([{
      id: "remote-required-missing", backupPath,
      sha256: verification.sha256,
      sizeBytes: verification.sizeBytes,
      createdAt: "2026-12-19T11:00:00.000Z"
    }]),
    remoteRequired: true,
    clock: () => new Date("2026-12-19T12:00:00.000Z")
  });
  const result = await monitor.inspect();
  assert.equal(result.status, "critical");
  assert.equal(result.remoteMissingCount, 1);
  assert.equal(result.checks[0].remoteBackupStatus, "missing");
});

test("verifies remote backup receipts through the configured remote verifier", async () => {
  const monitor = new DatabaseBackupHealthMonitor({
    manifest: createManifest([{
      id: "remote-verified", backupPath,
      sha256: verification.sha256,
      sizeBytes: verification.sizeBytes,
      createdAt: "2026-12-19T11:00:00.000Z",
      remoteBackup: {
        objectKey: "balabase/database-backups/remote-verified.sqlite",
        sha256: verification.sha256, sizeBytes: verification.sizeBytes,
        verifiedAt: "2026-12-19T11:30:00.000Z"
      }
    }]),
    verifyRemoteBackup: async () => ({ valid: true }),
    clock: () => new Date("2026-12-19T12:00:00.000Z")
  });
  const result = await monitor.inspect();
  assert.equal(result.status, "healthy");
  assert.equal(result.checks[0].remoteBackupStatus, "healthy");
});

test(
  "reports an empty backup manifest as critical",
  async () => {
    const monitor = new DatabaseBackupHealthMonitor({
      manifest: createManifest([])
    });

    const result = await monitor.inspect();

    assert.equal(result.status, "critical");
    assert.equal(result.backupCount, 0);
    assert.equal(result.verifiedCount, 0);
  }
);

test(
  "detects a missing backup file",
  async () => {
    const monitor = new DatabaseBackupHealthMonitor({
      manifest: createManifest([
        {
          id: "missing-backup",
          backupPath: join(
            temporaryDirectory,
            "missing.sqlite"
          ),
          sha256: "a".repeat(64),
          createdAt: "2026-12-19T11:00:00.000Z"
        }
      ])
    });

    const result = await monitor.inspect();

    assert.equal(result.status, "critical");
    assert.equal(result.failedCount, 1);
    assert.equal(result.checks[0].status, "failed");
  }
);

test(
  "detects a stale backup",
  async () => {
    const monitor = new DatabaseBackupHealthMonitor({
      manifest: createManifest([
        {
          id: "old-backup",
          backupPath,
          sha256: verification.sha256,
          createdAt: "2026-12-10T00:00:00.000Z"
        }
      ]),
      maxAgeMs: 24 * 60 * 60 * 1000,
      clock: () => new Date(
        "2026-12-19T12:00:00.000Z"
      )
    });

    const result = await monitor.inspect();

    assert.equal(result.status, "degraded");
    assert.equal(result.stale, true);
    assert.equal(result.verifiedCount, 1);
  }
);

test(
  "rejects an invalid freshness threshold",
  () => {
    assert.throws(
      () => new DatabaseBackupHealthMonitor({
        manifest: createManifest([]),
        maxAgeMs: 0
      }),
      /maxAgeMs/
    );
  }
);

test("does not expose verifier exception details in health output", async () => {
  const monitor = new DatabaseBackupHealthMonitor({
    manifest: createManifest([{
      id: "sensitive-backup",
      backupPath: "/private/provider/path/backup.sqlite",
      sha256: "a".repeat(64),
      createdAt: "2026-12-19T11:00:00.000Z"
    }]),
    verifyBackup: async () => {
      throw new Error("secret://provider-token and /private/host/path");
    },
    clock: () => new Date("2026-12-19T12:00:00.000Z")
  });
  const result = await monitor.inspect();
  const serialized = JSON.stringify(result);
  assert.equal(result.checks[0].status, "failed");
  assert.equal(result.checks[0].reason, "Backup verification could not be completed.");
  assert.equal(serialized.includes("provider-token"), false);
  assert.equal(serialized.includes("/private/host/path"), false);
});


test("verifies each backup with its recorded database-specific required tables", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-health-schema-"));
  const sessionPath = join(directory, "sessions.sqlite");
  const database = new DatabaseSync(sessionPath);
  database.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY);");
  database.close();
  try {
    const sessionVerification = await verifySQLiteBackup(sessionPath, { requiredTables: ["sessions"] });
    const monitor = new DatabaseBackupHealthMonitor({
      manifest: createManifest([{
        id: "session-backup",
        backupPath: sessionPath,
        sha256: sessionVerification.sha256,
        requiredTables: ["sessions"],
        createdAt: "2026-12-19T11:00:00.000Z"
      }]),
      clock: () => new Date("2026-12-19T12:00:00.000Z")
    });
    const result = await monitor.inspect();
    assert.equal(result.status, "healthy");
    assert.equal(result.verifiedCount, 1);
    assert.equal(result.failedCount, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test("exposes the verified committed-write watermark for recovery evidence", async () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-health-watermark-"));
  const backupPath = join(directory, "core.sqlite");
  const database = new DatabaseSync(backupPath);
  database.exec(`
    CREATE TABLE database_collections (id TEXT PRIMARY KEY);
    CREATE TABLE database_records (id TEXT PRIMARY KEY);
    CREATE TABLE balabase_recovery_watermark (
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
      committed_sequence INTEGER NOT NULL,
      last_transaction_id TEXT,
      committed_at TEXT
    );
    INSERT INTO balabase_recovery_watermark VALUES (1, 17, 'tx-17', '2026-12-30T12:00:00.000Z');
  `);
  database.close();
  try {
    const verification = await verifySQLiteBackup(backupPath);
    const monitor = new DatabaseBackupHealthMonitor({
      manifest: createManifest([{
        id: "watermark-backup",
        backupPath,
        sha256: verification.sha256,
        requiredTables: ["database_collections", "database_records"],
        committedWriteWatermark: verification.committedWriteWatermark,
        createdAt: "2026-12-30T12:00:00.000Z"
      }]),
      clock: () => new Date("2026-12-30T12:01:00.000Z")
    });
    const result = await monitor.inspect();
    assert.equal(result.status, "healthy");
    assert.equal(result.checks[0].watermarkAvailable, true);
    assert.equal(result.checks[0].committedWriteWatermark.sequence, 17);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
