/*
 * BALABASE CORE DATABASE BACKUP RUNTIME
 * Version: 1.0.0
 *
 * Starts verified local backups for registered
 * SQLite stores and coordinates retention,
 * optional artifact snapshots, and graceful shutdown.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { join, basename } from "node:path";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseBackupPolicy } from "./database-backup-policy.js";
import { DatabaseBackupService } from "./database-backup-service.js";
import { DatabaseBackupManifest } from "./database-backup-manifest.js";
import { DatabaseBackupScheduler } from "./database-backup-scheduler.js";
import { DatabaseBackupRetentionManager } from "./database-backup-retention-manager.js";
import { TigrisRemoteRetentionManager } from "./tigris-remote-retention-manager.js";

function parseBoolean(value, fallback, name) {
  if (value === undefined || value === null || value === "") return fallback;
  if (["true", "1", "yes"].includes(String(value).toLowerCase())) return true;
  if (["false", "0", "no"].includes(String(value).toLowerCase())) return false;
  throw new TypeError(`${name} must be true or false.`);
}

function parsePositiveInteger(value, fallback, name, minimum = 1) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new TypeError(`${name} must be an integer of at least ${minimum}.`);
  }
  return parsed;
}

export function createDatabaseBackupRuntime(options = {}) {
  const adapter = options.adapter;
  const sourcePath = options.sourcePath;

  if (!adapter?.database || typeof adapter.database.prepare !== "function") {
    throw new TypeError("A connected SQLite storage adapter is required.");
  }
  if (typeof sourcePath !== "string" || !sourcePath.trim()) {
    throw new TypeError("A core database source path is required.");
  }

  const environment = options.environment ?? process.env;
  const backupDirectory =
    options.backupDirectory ??
    environment.BALABASE_BACKUP_DIRECTORY ??
    "./data/backups";

  const policy = options.policy ?? new DatabaseBackupPolicy({
    enabled: parseBoolean(environment.BALABASE_BACKUP_ENABLED, true, "BALABASE_BACKUP_ENABLED"),
    backupDirectory,
    intervalMs: parsePositiveInteger(
      environment.BALABASE_BACKUP_INTERVAL_MS,
      24 * 60 * 60 * 1000,
      "BALABASE_BACKUP_INTERVAL_MS",
      1000
    ),
    keepLast: parsePositiveInteger(
      environment.BALABASE_BACKUP_KEEP_LAST,
      10,
      "BALABASE_BACKUP_KEEP_LAST"
    ),
    maxAgeDays: parsePositiveInteger(
      environment.BALABASE_BACKUP_MAX_AGE_DAYS,
      30,
      "BALABASE_BACKUP_MAX_AGE_DAYS"
    ),
    rate: parsePositiveInteger(
      environment.BALABASE_BACKUP_RATE,
      100,
      "BALABASE_BACKUP_RATE"
    )
  });

  const manifest = options.manifest ?? new DatabaseBackupManifest({
    manifestPath: options.manifestPath ?? join(policy.backupDirectory, "manifest.json")
  });
  const objectStorage = options.objectStorage ?? null;
  const remoteRetentionEnabled = parseBoolean(environment.BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED, false, "BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED");
  if (remoteRetentionEnabled && !objectStorage) throw new TypeError("Tigris remote retention requires configured remote object storage.");
  const remoteRetentionManager = remoteRetentionEnabled
    ? (options.remoteRetentionManager ?? new TigrisRemoteRetentionManager({objectStorage,clock:options.clock}))
    : null;
  const retentionManager = options.retentionManager ??
    new DatabaseBackupRetentionManager({
      manifest,
      backupDirectory: policy.backupDirectory
    });

  let lastSuccessAt = null;
  let lastError = null;
  let lastRetentionAt = null;
  let lastRetentionError = null;
  let lastArtifactSnapshot = null;
  let lastRemoteRetentionAt = null;
  let lastRemoteRetentionError = null;
  let lastRemoteRetentionResults = null;
  let remoteWriteVerified = false;
  let remoteReadVerified = false;

  const baseBackupService = options.backupService ?? new DatabaseBackupService();
  const targetId = options.targetId ?? "database";
  const backupService = {
    async createBackup(backupOptions) {
      const result = await baseBackupService.createBackup(backupOptions);
      if (objectStorage) {
        remoteWriteVerified = false;
        remoteReadVerified = false;
        const key = "database/" + targetId + "/" + basename(result.backupPath);
        const remote = await objectStorage.putObject({
          key,
          body: readFileSync(result.backupPath),
          contentType: "application/vnd.sqlite3"
        });
        result.remoteObject = { key: remote.key, sizeBytes: remote.sizeBytes, sha256: remote.sha256 };
        if (remote.sha256 !== result.sha256) throw new Error("Tigris backup checksum does not match the verified local backup.");
        remoteWriteVerified = true;
        if (typeof objectStorage.getObject === "function") {
          const retrieved = await objectStorage.getObject({ key });
          const retrievedBytes = Buffer.from(retrieved.body);
          const retrievedSha256 = createHash("sha256").update(retrievedBytes).digest("hex");
          if (retrievedSha256 !== result.sha256 || retrieved.sha256 !== retrievedSha256) {
            throw new Error("Tigris read-after-write verification failed for the uploaded database backup.");
          }
          remoteReadVerified = true;
        }
      }
      lastError = null;
      return result;
    }
  };

  const scheduler = new DatabaseBackupScheduler({
    policy,
    backupService,
    manifest,
    getAdapter: async () => adapter,
    getSourcePath: async () => sourcePath,
    requiredTables: options.requiredTables,
    timerApi: options.timerApi,
    clock: options.clock,
    onError(error) {
      lastError = error instanceof Error ? error.message : "Backup execution failed.";
      if (typeof options.onError === "function") options.onError(error);
    },
    async afterBackup({ backup, manifestEntry }) {
      lastSuccessAt = backup?.createdAt ?? new Date().toISOString();
      lastError = null;
      try {
        retentionManager.prune({
          keepLast: policy.keepLast,
          maxAgeDays: policy.maxAgeDays
        });
        lastRetentionAt = new Date().toISOString();
        lastRetentionError = null;
      } catch (error) {
        lastRetentionError = error instanceof Error
          ? error.message
          : "Backup retention failed.";
      }

      if (typeof options.afterBackup === "function") {
        lastArtifactSnapshot = await options.afterBackup({
          backup,
          manifestEntry,
          retainedEntries: manifest.listBackups()
        });
        if (lastArtifactSnapshot?.success !== true) {
          throw new Error("The additional backup artifact snapshot did not report success.");
        }
      }
      if (remoteRetentionEnabled && remoteRetentionManager) {
        try {
          const prefixes = ["database/" + targetId + "/"];
          if (targetId === "file-metadata") prefixes.push("file-snapshots/");
          const outcomes = [];
          for (const prefix of prefixes) {
            const plan = await remoteRetentionManager.plan({prefix,keepLast:policy.keepLast,maxAgeDays:policy.maxAgeDays});
            outcomes.push(await remoteRetentionManager.apply(plan,{confirm:true}));
          }
          lastRemoteRetentionResults = outcomes; lastRemoteRetentionAt = new Date().toISOString(); lastRemoteRetentionError = null;
        } catch (error) { lastRemoteRetentionError = error instanceof Error ? error.message : "Remote retention failed."; }
      }
      return { success: true, artifactSnapshot: lastArtifactSnapshot };
    }
  });

  return Object.freeze({
    policy,
    manifest,
    scheduler,
    start() {
      if (!policy.enabled) return false;
      const started = scheduler.start();
      if (started) {
        scheduler.runOnce().catch(error => {
          lastError = error instanceof Error ? error.message : "Initial backup failed.";
        });
      }
      return started;
    },
    runOnce() {
      return scheduler.runOnce().catch(error => {
        lastError = error instanceof Error ? error.message : "Backup execution failed.";
        throw error;
      });
    },
    async close() {
      scheduler.stop();
      await scheduler.waitForIdle();
    },
    getStatus() {
      return {
        ...scheduler.getStatus(),
        scope: "core_database_only",
        persistentStorageConfigured: Boolean(objectStorage),
        remoteStorageConfigured: Boolean(objectStorage),
        remoteWriteVerified,
        remoteReadVerified,
        remoteStorageVerified: remoteWriteVerified && remoteReadVerified,
        remoteStorageProvider: objectStorage ? "tigris" : "local",
        lastSuccessAt,
        lastError,
        lastRetentionAt,
        lastRetentionError,
        remoteRetentionEnabled,
        remoteRetentionAvailable: remoteRetentionManager !== null,
        lastRemoteRetentionAt,
        lastRemoteRetentionError,
        lastRemoteRetentionResults,
        fileContentsIncluded: lastArtifactSnapshot?.success === true,
        fileSnapshot: lastArtifactSnapshot ?? null
      };
    }
  });
}
