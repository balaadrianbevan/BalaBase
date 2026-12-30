
/*
 * BALABASE DATABASE RESTORE SERVICE
 * Version: 1.9.0
 *
 * Validates backups before restoration.
 * Verifies copied backup fingerprints.
 * Uses exclusive temporary-file creation.
 * Synchronizes restored data before publication.
 * Supports explicitly authorized replacement.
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
  renameSync,
  openSync,
  fsyncSync,
  closeSync,
  constants
} from "node:fs";

import {
  dirname,
  resolve
} from "node:path";

import {
  randomUUID
} from "node:crypto";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";


function inspectRegularFile(filePath, label) {
  let details;

  try {
    details = lstatSync(filePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }

    throw error;
  }

  if (
    details.isSymbolicLink() ||
    !details.isFile()
  ) {
    throw new Error(`${label} must be a regular file.`);
  }

  return details;
}


function syncFile(filePath) {
  const descriptor = openSync(filePath, "r+");

  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}


function syncDirectory(directoryPath) {
  let descriptor;

  try {
    descriptor = openSync(directoryPath, "r");
    fsyncSync(descriptor);
    return true;
  } catch {
    /*
     * Some operating systems do not support
     * synchronizing directory descriptors.
     */
    return false;
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  }
}


export class DatabaseRestoreService {
  async restoreDatabase(options = {}) {
    const {
      backupPath,
      destinationPath,
      expectedSHA256,
      confirmOfflineRestore = false,
      overwrite = false,
      requiredTables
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
      throw new Error(
        "Restore destination path is required."
      );
    }

    if (confirmOfflineRestore !== true) {
      throw new Error(
        "Offline restoration confirmation is required."
      );
    }

    if (typeof overwrite !== "boolean") {
      throw new Error(
        "Overwrite must be a boolean."
      );
    }

    if (
      expectedSHA256 !== undefined &&
      (
        typeof expectedSHA256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(expectedSHA256)
      )
    ) {
      throw new Error(
        "Expected SHA-256 fingerprint is invalid."
      );
    }

    const source = resolve(backupPath);
    const destination = resolve(destinationPath);

    if (source === destination) {
      throw new Error(
        "Restore source and destination must be different."
      );
    }

    const sourceDetails = inspectRegularFile(
      source,
      "Backup"
    );

    if (!sourceDetails) {
      throw new Error(
        "Backup file does not exist."
      );
    }

    const destinationDetails = inspectRegularFile(
      destination,
      "Restore destination"
    );

    if (destinationDetails && !overwrite) {
      throw new Error(
        "Restore destination already exists. Explicit overwrite is required."
      );
    }

    const verification = await verifySQLiteBackup(source, { requiredTables });

    if (!verification.valid) {
      throw new Error(
        "Backup failed integrity verification."
      );
    }

    if (
      expectedSHA256 !== undefined &&
      verification.sha256.toLowerCase() !==
        expectedSHA256.toLowerCase()
    ) {
      throw new Error(
        "Backup SHA-256 fingerprint does not match."
      );
    }

    const destinationDirectory = dirname(destination);

    mkdirSync(destinationDirectory, {
      recursive: true
    });

    /*
     * Recheck the destination after directory creation.
     */
    const latestDestination = inspectRegularFile(
      destination,
      "Restore destination"
    );

    if (latestDestination && !overwrite) {
      throw new Error(
        "Restore destination already exists. Explicit overwrite is required."
      );
    }

    const temporaryPath =
      `${destination}.${randomUUID()}.restore.tmp`;

    let published = false;

    try {
      /*
       * Exclusive creation prevents accidental
       * replacement of an existing temporary file.
       */
      copyFileSync(
        source,
        temporaryPath,
        constants.COPYFILE_EXCL
      );

      /*
       * Synchronize the copied file before verification.
       */
      syncFile(temporaryPath);

      const restoredVerification =
        await verifySQLiteBackup(temporaryPath, { requiredTables });

      if (
        !restoredVerification.valid ||
        restoredVerification.sha256 !== verification.sha256
      ) {
        throw new Error(
          "Temporary restored database failed verification."
        );
      }

      /*
       * Detect source changes during the copy operation.
       */
      const latestSourceVerification =
        await verifySQLiteBackup(source, { requiredTables });

      if (
        !latestSourceVerification.valid ||
        latestSourceVerification.sha256 !==
          restoredVerification.sha256
      ) {
        throw new Error(
          "Backup changed during restoration."
        );
      }

      if (overwrite) {
        /*
         * Atomic replacement on the same filesystem.
         * This explicitly authorized operation can
         * replace a destination changed by another process.
         */
        renameSync(temporaryPath, destination);
        published = true;
      } else {
        /*
         * Atomic no-overwrite publication.
         * Fails if another process creates destination first.
         */
        linkSync(temporaryPath, destination);
        published = true;

        unlinkSync(temporaryPath);
      }

      const directorySynced = syncDirectory(
        destinationDirectory
      );

      return {
        success: true,
        restoredPath: destination,
        sha256: restoredVerification.sha256,
        sizeBytes: restoredVerification.sizeBytes,
        integrityCheck: restoredVerification.integrityCheck,
        committedWriteWatermark: restoredVerification.committedWriteWatermark ?? null,
        directorySynced,
        restoredAt: new Date().toISOString()
      };

    } catch (error) {
      let cleanupError;

      if (existsSync(temporaryPath)) {
        try {
          unlinkSync(temporaryPath);
        } catch (cleanupFailure) {
          cleanupError = cleanupFailure;
        }
      }

      const failure = new Error(
        `Database restoration failed: ${error.message}`
      );

      failure.cause = error;
      failure.published = published;

      if (cleanupError) {
        failure.cleanupError = cleanupError;
      }

      throw failure;
    }
  }
}
