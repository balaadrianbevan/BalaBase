
/*
 * BALABASE DATABASE RECOVERY DRILL
 * Version: 1.9.2
 *
 * Performs an actual backup restoration,
 * verifies source and restored database integrity,
 * and checks recorded backup identity.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreService
} from "./database-restore-service.js";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

export class DatabaseRecoveryDrill {
  constructor(options = {}) {
    if (
      !options.manifest ||
      typeof options.manifest.listBackups !== "function" ||
      typeof options.manifest.verifyEntry !== "function"
    ) {
      throw new TypeError(
        "A valid database backup manifest is required."
      );
    }

    this.manifest = options.manifest;

    this.restoreService =
      options.restoreService ??
      new DatabaseRestoreService();

    this.temporaryDirectory =
      typeof options.temporaryDirectory === "string" &&
      options.temporaryDirectory.trim() !== ""
        ? options.temporaryDirectory
        : tmpdir();
  }

  async run(options = {}) {
    const entries = this.manifest.listBackups();

    if (entries.length === 0) {
      throw new Error(
        "Recovery drill cannot run: no backups are recorded."
      );
    }

    let selectedEntry;

    if (options.backupId !== undefined) {
      if (
        typeof options.backupId !== "string" ||
        options.backupId.trim() === ""
      ) {
        throw new TypeError(
          "backupId must be a non-empty string."
        );
      }

      selectedEntry = entries.find(
        entry => entry.id === options.backupId
      );

      if (!selectedEntry) {
        throw new Error(
          "The requested backup was not found."
        );
      }
    } else {
      selectedEntry = entries[0];
    }

    // Manifest verification is asynchronous.
    const manifestVerification =
      await this.manifest.verifyEntry(
        selectedEntry.id
      );

    if (
      !manifestVerification.valid ||
      !manifestVerification.hashMatches
    ) {
      throw new Error(
        "Recovery drill stopped: backup integrity or recorded hash verification failed."
      );
    }

    const temporaryPath = mkdtempSync(
      join(
        this.temporaryDirectory,
        "balabase-recovery-drill-"
      )
    );

    const restoredPath = join(
      temporaryPath,
      "recovered-database.sqlite"
    );

    try {
      const restoreResult =
        await this.restoreService.restoreDatabase({
          backupPath: selectedEntry.backupPath,
          destinationPath: restoredPath,
          expectedSHA256: selectedEntry.sha256,
          confirmOfflineRestore: true,
          overwrite: false
        });

      // Restored database verification is also asynchronous.
      const restoredVerification =
        await verifySQLiteBackup(restoredPath);

      if (
        !restoredVerification.valid ||
        restoredVerification.sha256 !== selectedEntry.sha256
      ) {
        throw new Error(
          "Recovery drill failed: restored database verification did not match the source backup."
        );
      }

      return {
        success: true,
        backupId: selectedEntry.id,
        backupPath: selectedEntry.backupPath,
        restoredSizeBytes:
          restoredVerification.sizeBytes,
        sha256: restoredVerification.sha256,
        integrityCheck:
          restoredVerification.integrityCheck,
        restoreResult,
        verifiedAt: new Date().toISOString()
      };
    } finally {
      rmSync(
        temporaryPath,
        {
          recursive: true,
          force: true
        }
      );
    }
  }
}
