/*
 * BALABASE DATABASE BACKUP SCHEDULER
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import { relative, resolve, sep } from "node:path";

function isInsideDirectory(directory, filePath) {
  const relativePath = relative(directory, filePath);

  return (
    relativePath !== "" &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`) &&
    !relativePath.startsWith(sep)
  );
}

export class DatabaseBackupScheduler {
  constructor(options = {}) {
    if (
      !options.backupService ||
      typeof options.backupService.createBackup !== "function"
    ) {
      throw new TypeError("A valid backup service is required.");
    }

    if (
      !options.manifest ||
      typeof options.manifest.recordBackup !== "function"
    ) {
      throw new TypeError("A valid backup manifest is required.");
    }

    if (
      !options.policy ||
      typeof options.policy.backupDirectory !== "string" ||
      !Number.isInteger(options.policy.intervalMs)
    ) {
      throw new TypeError("A valid backup policy is required.");
    }

    if (typeof options.getAdapter !== "function") {
      throw new TypeError("getAdapter must be a function.");
    }

    if (typeof options.getSourcePath !== "function") {
      throw new TypeError("getSourcePath must be a function.");
    }

    if (options.remotePublisher !== undefined && options.remotePublisher !== null &&
        typeof options.remotePublisher.publishBackup !== "function") {
      throw new TypeError("remotePublisher must provide publishBackup.");
    }
    if (options.policy.remoteRequired === true && !options.remotePublisher) {
      throw new TypeError("The backup policy requires a remote publisher.");
    }

    if (options.retentionManager !== undefined && options.retentionManager !== null &&
        typeof options.retentionManager.pruneWithRemote !== "function" &&
        typeof options.retentionManager.prune !== "function") {
      throw new TypeError("retentionManager must provide prune or pruneWithRemote.");
    }

    if (options.remotePublisher && typeof options.manifest.recordRemoteBackup !== "function") {
      throw new TypeError("A remote publisher requires a manifest with recordRemoteBackup.");
    }

    this.remotePublisher = options.remotePublisher ?? null;
    this.retentionManager = options.retentionManager ?? null;
    this.backupService = options.backupService;
    this.manifest = options.manifest;
    this.policy = options.policy;
    this.getAdapter = options.getAdapter;
    this.getSourcePath = options.getSourcePath;
    this.requiredTables = options.requiredTables;
    if (options.afterBackup !== undefined && typeof options.afterBackup !== "function") {
      throw new TypeError("afterBackup must be a function.");
    }
    if (options.afterRetention !== undefined && typeof options.afterRetention !== "function") {
      throw new TypeError("afterRetention must be a function.");
    }
    if (options.afterRetention && typeof options.manifest.listBackups !== "function") {
      throw new TypeError("afterRetention requires a manifest with listBackups.");
    }
    this.afterBackup = options.afterBackup ?? null;
    this.afterRetention = options.afterRetention ?? null;
    this.objectStorage = options.objectStorage ?? null;

    this.clock = options.clock ?? (() => new Date());
    this.onError = options.onError ?? (() => {});
    this.runOnStart = options.runOnStart === true;
    this.activeRun = null;

    this.timerApi = options.timerApi ?? {
      setInterval,
      clearInterval
    };

    this.timer = null;
    this.running = false;
    this.stopped = true;
  }

  runOnce() {
    if (!this.policy.enabled) return Promise.resolve({ success: false, skipped: true, reason: "Backup policy is disabled." });
    if (this.running) return Promise.resolve({ success: false, skipped: true, reason: "A backup is already running." });
    this.running = true;
    const operation = this.executeBackup();
    this.activeRun = operation;
    return operation;
  }

  async executeBackup() {
    try {
      const adapter = await this.getAdapter();
      const sourcePath = await this.getSourcePath();
      if (typeof sourcePath !== "string" || !sourcePath.trim()) throw new Error("A valid source database path is required.");
      const createdAt = this.clock();
      if (!(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime())) throw new Error("The scheduler clock returned an invalid date.");
      const filename = `balabase-${createdAt.getTime()}-${randomUUID()}.sqlite`;
      const destinationPath = resolve(this.policy.backupDirectory, filename);
      if (!isInsideDirectory(resolve(this.policy.backupDirectory), destinationPath)) throw new Error("Backup destination is outside its configured directory.");
      const backupResult = await this.backupService.createBackup({
        adapter, sourcePath, destinationPath, rate: this.policy.rate,
        requiredTables: this.requiredTables
      });
      if (!backupResult || backupResult.success !== true || typeof backupResult.backupPath !== "string") throw new Error("Backup service returned an invalid result.");
      const manifestEntry = await this.manifest.recordBackup({
        backupPath: backupResult.backupPath, sourcePath,
        createdAt: backupResult.createdAt ?? createdAt.toISOString(),
        requiredTables: this.requiredTables
      });
      const remoteBackup = this.remotePublisher
        ? await this.remotePublisher.publishBackup({
            backupPath: backupResult.backupPath, backupId: manifestEntry.id,
            expectedSHA256: manifestEntry.sha256, expectedSizeBytes: manifestEntry.sizeBytes,
            requiredTables: this.requiredTables
          })
        : null;
      if (remoteBackup) await this.manifest.recordRemoteBackup(manifestEntry.id, remoteBackup);
      const additionalBackup = this.afterBackup
        ? await this.afterBackup({
            backup: backupResult,
            manifestEntry,
            remoteBackup,
            backupDirectory: this.policy.backupDirectory,
            objectStorage: this.objectStorage,
            remoteRequired: this.policy.remoteRequired === true
          })
        : null;
      if (this.afterBackup && additionalBackup?.success !== true) {
        throw new Error("Additional backup operation did not report success.");
      }
      const retention = this.retentionManager
        ? await (typeof this.retentionManager.pruneWithRemote === "function"
            ? this.retentionManager.pruneWithRemote({ keepLast: this.policy.keepLast, maxAgeDays: this.policy.maxAgeDays, now: createdAt })
            : this.retentionManager.prune({ keepLast: this.policy.keepLast, maxAgeDays: this.policy.maxAgeDays, now: createdAt }))
        : null;
      const additionalRetention = this.afterRetention
        ? await this.afterRetention({
            retainedEntries: this.manifest.listBackups(),
            retention,
            manifestEntry,
            backupDirectory: this.policy.backupDirectory,
            objectStorage: this.objectStorage,
            remoteRequired: this.policy.remoteRequired === true
          })
        : null;
      if (this.afterRetention && additionalRetention?.success !== true) {
        throw new Error("Additional retention operation did not report success.");
      }
      return {
        success: true, backup: backupResult, manifestEntry, remoteBackup,
        retention, additionalBackup, additionalRetention
      };
    } finally {
      this.running = false;
      this.activeRun = null;
    }
  }

  async waitForIdle() {
    const activeRun = this.activeRun;
    if (activeRun) await activeRun;
    return !this.running;
  }

  start() {
    if (!this.policy.enabled) {
      return false;
    }

    if (this.timer !== null) {
      return false;
    }

    this.stopped = false;

    this.timer = this.timerApi.setInterval(() => {
      this.runOnce().catch((error) => {
        try {
          this.onError(error);
        } catch {
          // Error reporting must not break the scheduler.
        }
      });
    }, this.policy.intervalMs);

    if (this.runOnStart) {
      this.runOnce().catch((error) => {
        try {
          this.onError(error);
        } catch {
          // Error reporting must not break the scheduler.
        }
      });
    }

    return true;
  }

  stop() {
    if (this.timer === null) {
      this.stopped = true;
      return false;
    }

    this.timerApi.clearInterval(this.timer);
    this.timer = null;
    this.stopped = true;

    return true;
  }

  getStatus() {
    return {
      enabled: this.policy.enabled,
      running: this.running,
      scheduled: this.timer !== null,
      stopped: this.stopped,
      intervalMs: this.policy.intervalMs,
      remoteBackupEnabled: this.remotePublisher !== null,
      remoteBackupRequired: this.policy.remoteRequired === true,
      retentionEnabled: this.retentionManager !== null,
      additionalBackupEnabled: this.afterBackup !== null,
      additionalRetentionEnabled: this.afterRetention !== null
    };
  }
}
