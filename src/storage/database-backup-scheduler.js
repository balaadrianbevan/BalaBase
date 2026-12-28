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

    this.backupService = options.backupService;
    this.manifest = options.manifest;
    this.policy = options.policy;
    this.getAdapter = options.getAdapter;
    this.getSourcePath = options.getSourcePath;
    this.getRequiredTables = options.getRequiredTables ?? (async () => undefined);

    this.clock = options.clock ?? (() => new Date());
    this.onError = options.onError ?? (() => {});
    this.afterBackup = options.afterBackup ?? null;
    if (this.afterBackup !== null && typeof this.afterBackup !== "function") {
      throw new TypeError("afterBackup must be a function.");
    }
    this.idleWaiters = [];

    this.timerApi = options.timerApi ?? {
      setInterval,
      clearInterval
    };

    this.timer = null;
    this.running = false;
    this.stopped = true;
  }

  async runOnce() {
    if (!this.policy.enabled) {
      return {
        success: false,
        skipped: true,
        reason: "Backup policy is disabled."
      };
    }

    if (this.running) {
      return {
        success: false,
        skipped: true,
        reason: "A backup is already running."
      };
    }

    this.running = true;

    try {
      const adapter = await this.getAdapter();
      const sourcePath = await this.getSourcePath();
      const requiredTables = await this.getRequiredTables();

      if (typeof sourcePath !== "string" || !sourcePath.trim()) {
        throw new Error("A valid source database path is required.");
      }

      const createdAt = this.clock();

      if (!(createdAt instanceof Date) ||
          !Number.isFinite(createdAt.getTime())) {
        throw new Error("The scheduler clock returned an invalid date.");
      }

      const filename =
        `balabase-${createdAt.getTime()}-${randomUUID()}.sqlite`;

      const destinationPath = resolve(
        this.policy.backupDirectory,
        filename
      );

      if (!isInsideDirectory(
        resolve(this.policy.backupDirectory),
        destinationPath
      )) {
        throw new Error("Backup destination is outside its configured directory.");
      }

      const backupResult = await this.backupService.createBackup({
        adapter,
        sourcePath,
        destinationPath,
        rate: this.policy.rate,
        requiredTables
      });

      if (
        !backupResult ||
        backupResult.success !== true ||
        typeof backupResult.backupPath !== "string"
      ) {
        throw new Error("Backup service returned an invalid result.");
      }

      const manifestEntry = await this.manifest.recordBackup({
        backupPath: backupResult.backupPath,
        sourcePath,
        createdAt: backupResult.createdAt ?? createdAt.toISOString(),
        requiredTables
      });

      if (this.afterBackup) {
        try {
          await this.afterBackup({ backup: backupResult, manifestEntry });
        } catch (error) {
          try {
            this.onError(error);
          } catch {
            // Maintenance reporting must not invalidate a verified backup.
          }
        }
      }

      return {
        success: true,
        backup: backupResult,
        manifestEntry
      };
    } finally {
      this.running = false;
      const waiters = this.idleWaiters.splice(0);
      for (const resolveIdle of waiters) resolveIdle();
    }
  }

  waitForIdle() {
    if (!this.running) return Promise.resolve();
    return new Promise(resolveIdle => this.idleWaiters.push(resolveIdle));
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
      intervalMs: this.policy.intervalMs
    };
  }
}
