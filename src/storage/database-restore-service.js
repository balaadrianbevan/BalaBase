
/*
 * BALABASE DATABASE RESTORE SERVICE
 * Version: 1.8.0
 *
 * Validates a backup before restoring it.
 * Uses a temporary file and atomic publication.
 *
 * Restoration requires explicit offline confirmation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  linkSync,
  unlinkSync,
  renameSync
} from "node:fs";
import {
  dirname,
  resolve
} from "node:path";
import { randomUUID } from "node:crypto";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

export class DatabaseRestoreService {
  async restoreDatabase(options = {}) {
    const {
      backupPath,
      destinationPath,
      expectedSHA256,
      confirmOfflineRestore = false,
      overwrite = false
    } = options;

    if (
      typeof backupPath !== "string" ||
      !backupPath.trim()
    ) {
      throw new Error("Backup path is required.");
    }

    if (
      typeof destinationPath !== "string" ||
      !destinationPath.trim()
    ) {
      throw new Error("Restore destination path is required.");
    }

    if (confirmOfflineRestore !== true) {
      throw new Error(
        "Offline restoration confirmation is required."
      );
    }

    if (typeof overwrite !== "boolean") {
      throw new Error("Overwrite must be a boolean.");
    }

    const source = resolve(backupPath);
    const destination = resolve(destinationPath);

    if (source === destination) {
      throw new Error(
        "Restore source and destination must be different."
      );
    }

    if (!existsSync(source)) {
      throw new Error("Backup file does not exist.");
    }

    const sourceDetails = lstatSync(source);

    if (
      sourceDetails.isSymbolicLink() ||
      !sourceDetails.isFile()
    ) {
      throw new Error("Backup must be a regular file.");
    }

    if (existsSync(destination)) {
      const destinationDetails = lstatSync(destination);

      if (
        destinationDetails.isSymbolicLink() ||
        !destinationDetails.isFile()
      ) {
        throw new Error(
          "Restore destination must be a regular file."
        );
      }

      if (!overwrite) {
        throw new Error(
          "Restore destination already exists. Explicit overwrite is required."
        );
      }
    }

    const verification = await verifySQLiteBackup(source);

    if (!verification.valid) {
      throw new Error(
        "Backup failed integrity verification."
      );
    }

    if (
      expectedSHA256 !== undefined &&
      (
        typeof expectedSHA256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(expectedSHA256) ||
        verification.sha256.toLowerCase() !==
          expectedSHA256.toLowerCase()
      )
    ) {
      throw new Error(
        "Backup SHA-256 fingerprint does not match."
      );
    }

    mkdirSync(dirname(destination), {
      recursive: true
    });

    const temporaryPath =
      `${destination}.${randomUUID()}.restore.tmp`;

    try {
      copyFileSync(source, temporaryPath);

      const restoredVerification =
        await verifySQLiteBackup(temporaryPath);

      if (
        !restoredVerification.valid ||
        restoredVerification.sha256 !== verification.sha256
      ) {
        throw new Error(
          "Temporary restored database failed verification."
        );
      }

      if (overwrite) {
        renameSync(temporaryPath, destination);
      } else {
        /*
         * Hard-link publication fails safely if another
         * process creates the destination first.
         */
        linkSync(temporaryPath, destination);
        unlinkSync(temporaryPath);
      }

      return {
        success: true,
        restoredPath: destination,
        sha256: restoredVerification.sha256,
        sizeBytes: restoredVerification.sizeBytes,
        integrityCheck: restoredVerification.integrityCheck,
        restoredAt: new Date().toISOString()
      };
    } catch (error) {
      if (existsSync(temporaryPath)) {
        unlinkSync(temporaryPath);
      }

      throw new Error(
        `Database restoration failed: ${error.message}`
      );
    }
  }
}
