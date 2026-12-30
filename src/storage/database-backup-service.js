
/*
 * BALABASE DATABASE BACKUP SERVICE
 * Version: 1.8.0
 *
 * Uses SQLite's online backup API to create a
 * consistent disk-backed database snapshot.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { backup } from "node:sqlite";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  linkSync,
  unlinkSync
} from "node:fs";
import {
  dirname,
  resolve
} from "node:path";
import { randomUUID } from "node:crypto";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

function requirePath(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(`${label} is required.`);
  }

  return resolve(value);
}

function requireRegularFile(path, label) {
  if (!existsSync(path)) {
    throw new Error(`${label} does not exist.`);
  }

  const details = lstatSync(path);

  if (
    details.isSymbolicLink() ||
    !details.isFile()
  ) {
    throw new Error(`${label} must be a regular file.`);
  }
}

export class DatabaseBackupService {
  async createBackup(options = {}) {
    const {
      adapter,
      sourcePath,
      destinationPath,
      rate = 100,
      requiredTables = ["database_collections", "database_records"]
    } = options;

    if (
      !adapter ||
      !adapter.database ||
      typeof adapter.database.prepare !== "function"
    ) {
      throw new Error("A connected SQLite adapter is required.");
    }

    const source = requirePath(sourcePath, "Source database path");
    const destination = requirePath(
      destinationPath,
      "Backup destination path"
    );

    if (source === destination) {
      throw new Error("Backup destination cannot be the source database.");
    }

    if (
      !Number.isInteger(rate) ||
      rate < 1 ||
      rate > 10000
    ) {
      throw new Error("Backup rate must be an integer from 1 to 10000.");
    }

    requireRegularFile(source, "Source database");

    mkdirSync(dirname(destination), {
      recursive: true
    });

    if (existsSync(destination)) {
      throw new Error("Backup destination already exists.");
    }

    const temporaryPath = `${destination}.${randomUUID()}.tmp`;

    try {
      const pagesTransferred = await backup(
        adapter.database,
        temporaryPath,
        { rate }
      );

      const verification = await verifySQLiteBackup(
        temporaryPath,
        { requiredTables }
      );

      if (!verification.valid) {
        throw new Error(
          "Backup integrity verification failed."
        );
      }

      /*
       * linkSync publishes the completed temporary file
       * without replacing an existing destination.
       */
      linkSync(temporaryPath, destination);
      unlinkSync(temporaryPath);

      return {
        success: true,
        backupPath: destination,
        pagesTransferred,
        sizeBytes: verification.sizeBytes,
        sha256: verification.sha256,
        integrityCheck: verification.integrityCheck,
        committedWriteWatermark: verification.committedWriteWatermark ?? null,
        createdAt: new Date().toISOString()
      };
    } catch (error) {
      if (existsSync(temporaryPath)) {
        unlinkSync(temporaryPath);
      }

      throw new Error(
        `Database backup failed: ${error.message}`
      );
    }
  }
}