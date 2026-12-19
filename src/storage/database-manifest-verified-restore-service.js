/*
 * BALABASE MANIFEST VERIFIED RESTORE SERVICE
 * Version: 1.0.0
 *
 * Requires manifest verification before restoration.
 * Uses the existing SQLite restore and integrity systems.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { resolve } from "node:path";

import {
  DatabaseRestoreService
} from "./database-restore-service.js";

import {
  validateManifestVerifiedRestoreOptions
} from "./database-manifest-verified-restore-contract.js";

export class DatabaseManifestVerifiedRestoreService {
  constructor(options = {}) {
    const {
      manifest,
      restoreService = new DatabaseRestoreService()
    } = options;

    if (
      !manifest ||
      typeof manifest.listBackups !== "function" ||
      typeof manifest.verifyEntry !== "function"
    ) {
      throw new TypeError(
        "A valid database backup manifest is required."
      );
    }

    if (
      !restoreService ||
      typeof restoreService.restoreDatabase !== "function"
    ) {
      throw new TypeError(
        "A valid database restore service is required."
      );
    }

    this.manifest = manifest;
    this.restoreService = restoreService;
  }

  async restoreDatabase(options = {}) {
    const request =
      validateManifestVerifiedRestoreOptions(options);

    const entries = this.manifest.listBackups();

    if (!Array.isArray(entries)) {
      throw new Error(
        "Backup manifest returned an invalid entry list."
      );
    }

    const entry = entries.find(
      backup => backup.id === request.backupId
    );

    if (!entry) {
      throw new Error(
        "Verified backup entry was not found in the manifest."
      );
    }

    if (
      typeof entry.backupPath !== "string" ||
      typeof entry.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(entry.sha256)
    ) {
      throw new Error(
        "Backup manifest entry has invalid integrity metadata."
      );
    }

    // Verify the actual backup against its recorded manifest entry.
    const verification =
      await this.manifest.verifyEntry(entry.id);

    if (
      verification.id !== entry.id ||
      verification.valid !== true ||
      verification.hashMatches !== true ||
      typeof verification.sha256 !== "string" ||
      typeof verification.recordedSHA256 !== "string" ||
      verification.sha256.toLowerCase() !==
        entry.sha256.toLowerCase() ||
      verification.recordedSHA256.toLowerCase() !==
        entry.sha256.toLowerCase() ||
      typeof verification.backupPath !== "string" ||
      resolve(verification.backupPath) !==
        resolve(entry.backupPath)
    ) {
      throw new Error(
        "Manifest backup verification failed. Restoration was rejected."
      );
    }

    // The existing restore service performs another integrity check,
    // validates expectedSHA256 and verifies the temporary restored copy.
    const result =
      await this.restoreService.restoreDatabase({
        backupPath: entry.backupPath,
        destinationPath: request.destinationPath,
        expectedSHA256: entry.sha256,
        confirmOfflineRestore:
          request.confirmOfflineRestore,
        overwrite: request.overwrite
      });

    return {
      ...result,
      backupId: entry.id,
      manifestVerified: true,
      manifestSHA256: entry.sha256
    };
  }
}
