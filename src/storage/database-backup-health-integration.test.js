/*
 * BALABASE DATABASE BACKUP HEALTH INTEGRATION TESTS
 * Version: 1.0.0
 *
 * Tests the health monitor and persistent
 * health history working together.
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

import {
  DatabaseBackupHealthStore
} from "./database-backup-health-store.js";

test(
  "verifies a backup and persists its health report",
  async () => {
    const directory = mkdtempSync(
      join(tmpdir(), "balabase-health-integration-")
    );

    try {
      const backupPath = join(
        directory,
        "integration.sqlite"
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

      const verification =
        await verifySQLiteBackup(backupPath);

      const manifest = {
        listBackups() {
          return [
            {
              id: "integration-backup",
              backupPath,
              sha256: verification.sha256,
              createdAt: "2026-12-19T11:00:00.000Z"
            }
          ];
        }
      };

      const monitor = new DatabaseBackupHealthMonitor({
        manifest,
        clock: () => new Date(
          "2026-12-19T12:00:00.000Z"
        )
      });

      const store = new DatabaseBackupHealthStore({
        filePath: join(
          directory,
          "health-history.json"
        )
      });

      const report = await monitor.inspect();
      const saved = store.append(report);
      const restored = store.latest();

      assert.equal(report.status, "healthy");
      assert.equal(report.verifiedCount, 1);
      assert.equal(saved.status, "healthy");
      assert.equal(restored.status, "healthy");
      assert.equal(restored.checks[0].backupId, "integration-backup");
    } finally {
      rmSync(
        directory,
        {
          recursive: true,
          force: true
        }
      );
    }
  }
);
