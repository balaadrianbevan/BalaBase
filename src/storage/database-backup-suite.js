/*
 * BALABASE MULTI-DATABASE BACKUP SUITE
 * Version: 1.0.0
 *
 * Schedules independent verified SQLite backups for
 * every registered persistent database store.
 *
 * Uploaded file contents are included through the
 * linked file-metadata snapshot callback when configured.
 * Database stores remain independent, non-atomic snapshots.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { join } from "node:path";
import { createDatabaseBackupRuntime } from "./database-backup-runtime.js";

const TARGET_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

const DEFAULT_REQUIRED_TABLES = Object.freeze({
  core: ["database_collections", "database_records"],
  users: ["users"],
  sessions: ["sessions"],
  projects: ["projects", "project_members"],
  "file-metadata": ["stored_files"],
  "file-quotas": [
    "project_file_quotas",
    "project_file_usage",
    "owner_file_quotas",
    "file_upload_reservations"
  ],
  "migration-audit": ["database_shard_migration_recovery_audit"]
});

export function createDatabaseBackupSuite(options = {}) {
  if (typeof options.backupDirectory !== "string" || !options.backupDirectory.trim()) {
    throw new TypeError("A backup directory is required.");
  }
  if (!Array.isArray(options.targets) || options.targets.length === 0) {
    throw new TypeError("At least one database backup target is required.");
  }

  const environment = options.environment ?? process.env;
  const seen = new Set();
  const runtimes = new Map();

  for (const target of options.targets) {
    if (!target || typeof target.id !== "string" || !TARGET_ID_PATTERN.test(target.id)) {
      throw new TypeError("Every backup target requires a valid unique ID.");
    }
    if (seen.has(target.id)) {
      throw new TypeError(`Duplicate backup target ID: ${target.id}`);
    }
    seen.add(target.id);

    if (!target.adapter?.database || typeof target.adapter.database.prepare !== "function") {
      throw new TypeError(`Backup target ${target.id} requires a connected SQLite database.`);
    }
    if (typeof target.sourcePath !== "string" || !target.sourcePath.trim()) {
      throw new TypeError(`Backup target ${target.id} requires a source path.`);
    }

    const runtime = createDatabaseBackupRuntime({
      adapter: target.adapter,
      sourcePath: target.sourcePath,
      backupService: target.backupService,
      objectStorage: options.objectStorage,
      targetId: target.id,
      afterBackup: target.afterBackup,
      requiredTables: target.requiredTables ?? DEFAULT_REQUIRED_TABLES[target.id] ?? [],
      backupDirectory: join(options.backupDirectory, target.id),
      environment,
      ...(options.timerApi ? { timerApi: options.timerApi } : {}),
      ...(options.clock ? { clock: options.clock } : {})
    });

    runtimes.set(target.id, runtime);
  }

  let closed = false;

  return Object.freeze({
    start() {
      if (closed) throw new Error("Backup suite is closed.");
      let started = false;
      for (const runtime of runtimes.values()) {
        started = runtime.start() || started;
      }
      return started;
    },

    async runOnce() {
      if (closed) throw new Error("Backup suite is closed.");
      const results = {};
      const errors = {};

      for (const [id, runtime] of runtimes) {
        try {
          results[id] = await runtime.runOnce();
        } catch (error) {
          errors[id] = error instanceof Error ? error.message : "Backup failed.";
        }
      }

      return {
        success: Object.keys(errors).length === 0,
        results,
        errors
      };
    },

    async close() {
      if (closed) return;
      closed = true;
      const outcomes = await Promise.allSettled(
        [...runtimes.values()].map(runtime => runtime.close())
      );
      const failures = outcomes.filter(result => result.status === "rejected");
      if (failures.length > 0) {
        throw new AggregateError(
          failures.map(result => result.reason),
          "One or more database backup runtimes failed to close."
        );
      }
    },

    getStatus() {
      const targets = {};
      let enabledCount = 0;
      let scheduledCount = 0;
      let runningCount = 0;
      let remoteRetentionEnabledCount = 0;
      let remoteRetentionAvailableCount = 0;
      let remoteRetentionErrorCount = 0;

      for (const [id, runtime] of runtimes) {
        const status = runtime.getStatus();
        targets[id] = status;
        if (status.enabled) enabledCount++;
        if (status.scheduled) scheduledCount++;
        if (status.running) runningCount++;
        if (status.remoteRetentionEnabled) remoteRetentionEnabledCount++;
        if (status.remoteRetentionAvailable) remoteRetentionAvailableCount++;
        if (status.lastRemoteRetentionError) remoteRetentionErrorCount++;
      }

      return {
        enabled: enabledCount === runtimes.size,
        targetCount: runtimes.size,
        enabledCount,
        scheduledCount,
        runningCount,
        scope: "registered_sqlite_databases",
        fileContentsIncluded: targets["file-metadata"]?.fileContentsIncluded === true,
        fileSnapshot: targets["file-metadata"]?.fileSnapshot ?? null,
        persistentStorageConfigured: [...runtimes.values()].every(runtime => runtime.getStatus().persistentStorageConfigured),
        remoteStorageConfigured: Boolean(options.objectStorage),
        remoteWriteVerified: Boolean(options.objectStorage) && [...runtimes.values()].every(runtime => runtime.getStatus().remoteWriteVerified),
        remoteReadVerified: Boolean(options.objectStorage) && [...runtimes.values()].every(runtime => runtime.getStatus().remoteReadVerified),
        remoteStorageVerified: Boolean(options.objectStorage) && [...runtimes.values()].every(runtime => runtime.getStatus().remoteStorageVerified),
        remoteStorageProvider: options.objectStorage ? "tigris" : "local",
        remoteRetentionEnabled: remoteRetentionEnabledCount > 0,
        remoteRetentionEnabledCount,
        remoteRetentionAvailable: remoteRetentionAvailableCount > 0,
        remoteRetentionAvailableCount,
        remoteRetentionErrorCount,
        targets
      };
    }
  });
}
