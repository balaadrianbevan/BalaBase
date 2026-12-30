/*
 * BALABASE DATABASE BACKUP HEALTH MONITOR
 * Version: 1.0.0
 *
 * Checks backup availability, freshness,
 * SQLite integrity and recorded fingerprints.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { verifySQLiteBackup } from "./database-backup-integrity.js";

export class DatabaseBackupHealthMonitor {
  constructor(options = {}) {
    if (
      !options.manifest ||
      typeof options.manifest.listBackups !== "function"
    ) {
      throw new TypeError("A valid backup manifest is required.");
    }

    const maxAgeMs = options.maxAgeMs ?? 48 * 60 * 60 * 1000;

    if (
      !Number.isSafeInteger(maxAgeMs) ||
      maxAgeMs < 1000
    ) {
      throw new TypeError(
        "maxAgeMs must be an integer of at least 1000."
      );
    }

    this.manifest = options.manifest;
    this.maxAgeMs = maxAgeMs;
    this.clock = options.clock ?? (() => new Date());
    this.verifyBackup =
      options.verifyBackup ?? verifySQLiteBackup;
    this.verifyRemoteBackup = options.verifyRemoteBackup ?? null;
    this.remoteRequired = options.remoteRequired ?? false;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    if (typeof this.remoteRequired !== "boolean") {
      throw new TypeError("remoteRequired must be a boolean.");
    }

    if (this.verifyRemoteBackup !== null && typeof this.verifyRemoteBackup !== "function") {
      throw new TypeError("verifyRemoteBackup must be a function.");
    }

    if (typeof this.verifyBackup !== "function") {
      throw new TypeError(
        "verifyBackup must be a function."
      );
    }
  }

  async inspect() {
    const now = this.clock();

    if (
      !(now instanceof Date) ||
      !Number.isFinite(now.getTime())
    ) {
      throw new Error("Health monitor clock returned an invalid date.");
    }

    const entries = this.manifest.listBackups();

    if (!Array.isArray(entries)) {
      throw new Error(
        "Backup manifest returned an invalid backup list."
      );
    }

    const checks = [];

    for (const entry of entries) {
      if (
        !entry ||
        typeof entry.id !== "string" ||
        typeof entry.backupPath !== "string" ||
        !Number.isFinite(new Date(entry.createdAt).getTime())
      ) {
        checks.push({
          backupId: entry?.id ?? null,
          status: "failed",
          reason: "Invalid backup manifest entry."
        });

        continue;
      }

      try {
        const verification = await this.verifyBackup(
          entry.backupPath,
          { requiredTables: entry.requiredTables }
        );

        const hashMatches =
          typeof entry.sha256 === "string" &&
          verification.sha256 === entry.sha256;

        if (!verification.valid || !hashMatches) {
          checks.push({
            backupId: entry.id,
            status: "failed",
            reason: !verification.valid
              ? "SQLite integrity verification failed."
              : "Backup fingerprint does not match the manifest.",
            hashMatches
          });

          continue;
        }

        let remoteBackupStatus = this.remoteRequired ? "missing" : "not-configured";
        if (entry.remoteBackup) {
          remoteBackupStatus = "unverified";
          if (this.verifyRemoteBackup) {
            try {
              const remoteVerification = await this.verifyRemoteBackup(entry.remoteBackup, entry);
              remoteBackupStatus = remoteVerification?.valid === true ? "healthy" : "failed";
            } catch {
              remoteBackupStatus = "failed";
            }
          }
        }
        checks.push({
          backupId: entry.id,
          status: ["failed", "missing"].includes(remoteBackupStatus) ? "failed" : "healthy",
          sizeBytes: verification.sizeBytes,
          sha256: verification.sha256,
          integrityCheck: verification.integrityCheck,
          hashMatches: true,
          remoteBackupStatus,
          watermarkAvailable: verification.watermarkAvailable === true,
          committedWriteWatermark: verification.committedWriteWatermark ?? null
        });
      } catch {
        // Verification exceptions may contain filesystem paths or provider
        // details. Health output is safe for operational dashboards and APIs.
        checks.push({
          backupId: entry.id,
          status: "failed",
          reason: "Backup verification could not be completed."
        });
      }
    }

    const newest = [...entries]
      .filter(entry =>
        entry &&
        Number.isFinite(new Date(entry.createdAt).getTime())
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt) - new Date(a.createdAt)
      )[0];

    const latestBackupAt = newest
      ? new Date(newest.createdAt).toISOString()
      : null;

    const ageMs = latestBackupAt
      ? Math.max(
          0,
          now.getTime() - new Date(latestBackupAt).getTime()
        )
      : null;

    const verifiedCount = checks.filter(
      check => check.status === "healthy"
    ).length;

    const failedCount = checks.length - verifiedCount;
    const remoteUnverifiedCount = checks.filter(
      check => check.remoteBackupStatus === "unverified"
    ).length;
    const remoteMissingCount = checks.filter(
      check => check.remoteBackupStatus === "missing"
    ).length;

    const stale =
      ageMs === null || ageMs > this.maxAgeMs;

    let status = "healthy";

    if (entries.length === 0 || verifiedCount === 0) {
      status = "critical";
    } else if (failedCount > 0 || stale || remoteUnverifiedCount > 0 || remoteMissingCount > 0) {
      status = "degraded";
    }

    return {
      status,
      checkedAt: now.toISOString(),
      backupCount: entries.length,
      remoteRequired: this.remoteRequired,
      verifiedCount,
      failedCount,
      remoteUnverifiedCount,
      remoteMissingCount,
      latestBackupAt,
      ageMs,
      stale,
      checks
    };
  }
}
