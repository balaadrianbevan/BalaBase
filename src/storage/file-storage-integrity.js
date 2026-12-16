
/*
 * BALABASE FILE STORAGE INTEGRITY
 * Module: File Metadata and Disk Integrity Auditing
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 * Runtime: Node.js 22.13+
 */

import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

export class FileStorageIntegrityError extends Error {
  constructor(message, code = "FILE_STORAGE_INTEGRITY_ERROR") {
    super(message);
    this.name = "FileStorageIntegrityError";
    this.code = code;
  }
}

export class BalaBaseFileStorageIntegrity {
  constructor(options = {}) {
    this.fileStorage = options.fileStorage;

    if (
      !this.fileStorage ||
      !this.fileStorage.database ||
      typeof this.fileStorage.database.prepare !== "function" ||
      typeof this.fileStorage.storagePath !== "string"
    ) {
      throw new TypeError(
        "A valid BalaBase file storage engine is required."
      );
    }

    this.storagePath = resolve(this.fileStorage.storagePath);
  }

  isSafeStoredName(value) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 255
    ) {
      return false;
    }

    if (basename(value) !== value) {
      return false;
    }

    const fullPath = resolve(this.storagePath, value);

    return dirname(fullPath) === this.storagePath;
  }

  async audit() {
    let diskEntries = [];

    try {
      diskEntries = await readdir(this.storagePath, {
        withFileTypes: true
      });
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw new FileStorageIntegrityError(
          "Storage directory could not be inspected.",
          "STORAGE_DIRECTORY_UNAVAILABLE"
        );
      }
    }

    const diskFiles = diskEntries.filter(entry => entry.isFile());
    const diskNames = new Set(
      diskFiles.map(entry => entry.name)
    );

    const records = this.fileStorage.database.prepare(`
      SELECT
        id,
        owner_id,
        project_id,
        stored_name,
        size,
        created_at
      FROM stored_files
      ORDER BY created_at ASC
    `).all();

    const referencedNames = new Set();

    const missingFiles = [];
    const orphanFiles = [];
    const sizeMismatches = [];
    const temporaryFiles = [];
    const invalidStoredNames = [];

    for (const record of records) {
      if (!this.isSafeStoredName(record.stored_name)) {
        invalidStoredNames.push({
          fileId: record.id,
          storedName: record.stored_name
        });
        continue;
      }

      referencedNames.add(record.stored_name);

      const filePath = join(
        this.storagePath,
        record.stored_name
      );

      let fileStats;

      try {
        fileStats = await stat(filePath);
      } catch (error) {
        if (error.code === "ENOENT") {
          missingFiles.push({
            fileId: record.id,
            ownerId: record.owner_id,
            projectId: record.project_id,
            storedName: record.stored_name,
            expectedSize: record.size
          });
          continue;
        }

        throw new FileStorageIntegrityError(
          "A stored file could not be inspected.",
          "FILE_INSPECTION_FAILED"
        );
      }

      if (!fileStats.isFile()) {
        missingFiles.push({
          fileId: record.id,
          ownerId: record.owner_id,
          projectId: record.project_id,
          storedName: record.stored_name,
          expectedSize: record.size
        });
        continue;
      }

      if (fileStats.size !== record.size) {
        sizeMismatches.push({
          fileId: record.id,
          storedName: record.stored_name,
          expectedSize: record.size,
          actualSize: fileStats.size
        });
      }
    }

    for (const name of diskNames) {
      if (name.endsWith(".tmp")) {
        temporaryFiles.push(name);
        continue;
      }

      if (!referencedNames.has(name)) {
        orphanFiles.push(name);
      }
    }

    return {
      success: true,
      generatedAt: new Date().toISOString(),

      summary: {
        databaseRecords: records.length,
        diskFiles: diskFiles.length,
        missingFiles: missingFiles.length,
        orphanFiles: orphanFiles.length,
        sizeMismatches: sizeMismatches.length,
        temporaryFiles: temporaryFiles.length,
        invalidStoredNames: invalidStoredNames.length,
        healthy: (
          missingFiles.length === 0 &&
          orphanFiles.length === 0 &&
          sizeMismatches.length === 0 &&
          temporaryFiles.length === 0 &&
          invalidStoredNames.length === 0
        )
      },

      missingFiles,
      orphanFiles,
      sizeMismatches,
      temporaryFiles,
      invalidStoredNames
    };
  }
}
