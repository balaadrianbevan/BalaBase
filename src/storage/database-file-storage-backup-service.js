/*
 * BALABASE FILE STORAGE SNAPSHOT BACKUP SERVICE
 * Version: 1.0.0
 *
 * Copies only file objects referenced by a verified
 * SQLite metadata snapshot, checks sizes and SHA-256,
 * and publishes a per-snapshot manifest.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import {
  copyFileSync,
  readFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { constants, realpathSync } from "node:fs";

const STORED_NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i;

function inside(directory, candidate) {
  const rel = relative(directory, candidate);
  return rel !== "" && rel !== ".." &&
    !rel.startsWith(`..${sep}`) && !rel.startsWith(sep);
}

function requireDirectoryEntries(path) {
  return readdirSync(path, { withFileTypes: true });
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function regularFile(path, label) {
  const details = lstatSync(path);
  if (details.isSymbolicLink() || !details.isFile()) {
    throw new Error(`${label} must be a regular file.`);
  }
  return details;
}

export class DatabaseFileStorageBackupService {
  constructor(options = {}) {
    if (typeof options.storagePath !== "string" || !options.storagePath.trim()) {
      throw new TypeError("storagePath is required.");
    }
    if (typeof options.backupDirectory !== "string" || !options.backupDirectory.trim()) {
      throw new TypeError("backupDirectory is required.");
    }
    this.storagePath = resolve(options.storagePath);
    this.backupDirectory = resolve(options.backupDirectory);
    this.contentStore = options.contentStore ?? null;
    if (this.contentStore && typeof this.contentStore.getObject !== "function") {
      throw new TypeError("contentStore must provide getObject when configured.");
    }
  }

  async createSnapshot(options = {}) {
    if (typeof options.databaseBackupPath !== "string" || !options.databaseBackupPath.trim()) {
      throw new TypeError("A verified database backup path is required.");
    }
    const databaseBackupPath = resolve(options.databaseBackupPath);
    const snapshotId = options.snapshotId;

    if (!existsSync(databaseBackupPath)) {
      throw new Error("A verified database backup is required.");
    }
    if (typeof snapshotId !== "string" || !/^[a-f0-9-]{16,64}$/i.test(snapshotId)) {
      throw new TypeError("A valid snapshot ID is required.");
    }
    if (typeof options.databaseBackupSha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(options.databaseBackupSha256)) {
      throw new TypeError("A database backup SHA-256 is required.");
    }

    regularFile(databaseBackupPath, "Database backup");
    if (sha256(databaseBackupPath) !== options.databaseBackupSha256) {
      throw new Error("Database backup hash does not match the verified backup result.");
    }

    const destinationRoot = join(this.backupDirectory, "file-contents");
    const snapshotDirectory = join(destinationRoot, snapshotId);
    if (!inside(this.backupDirectory, snapshotDirectory) || existsSync(snapshotDirectory)) {
      throw new Error("File snapshot destination is invalid or already exists.");
    }

    mkdirSync(destinationRoot, { recursive: true, mode: 0o700 });
    mkdirSync(snapshotDirectory, { recursive: false, mode: 0o700 });

    let database;
    try {
      database = new DatabaseSync(databaseBackupPath, { readOnly: true, timeout: 5000 });
      const table = database.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stored_files'"
      ).get();
      if (!table) throw new Error("File metadata backup is missing stored_files.");

      const rows = database.prepare(
        "SELECT stored_name, size FROM stored_files ORDER BY stored_name"
      ).all();

      const files = [];
      let totalBytes = 0;

      for (const row of rows) {
        if (typeof row.stored_name !== "string" || !STORED_NAME_PATTERN.test(row.stored_name)) {
          throw new Error("File metadata contains an invalid stored filename.");
        }
        if (!Number.isSafeInteger(Number(row.size)) || Number(row.size) < 1) {
          throw new Error("File metadata contains an invalid file size.");
        }

        const destinationPath = resolve(snapshotDirectory, row.stored_name);
        if (!inside(snapshotDirectory, destinationPath)) {
          throw new Error("A snapshot file path escaped its configured directory.");
        }

        if (this.contentStore) {
          const remoteBytes = await this.contentStore.getObject({
            storedName: row.stored_name
          });
          if (!Buffer.isBuffer(remoteBytes) || remoteBytes.length !== Number(row.size)) {
            throw new Error(`Remote stored file size does not match metadata: ${row.stored_name}`);
          }
          writeFileSync(destinationPath, remoteBytes, {
            flag: "wx",
            mode: 0o600
          });
        } else {
          const sourcePath = resolve(this.storagePath, row.stored_name);
          if (!inside(this.storagePath, sourcePath)) {
            throw new Error("A stored file path escaped its configured directory.");
          }
          const sourceInfo = regularFile(sourcePath, "Stored file");
          if (sourceInfo.size !== Number(row.size)) {
            throw new Error(`Stored file size does not match metadata: ${row.stored_name}`);
          }
          copyFileSync(sourcePath, destinationPath);
        }

        const copiedInfo = regularFile(destinationPath, "Copied stored file");
        if (copiedInfo.size !== Number(row.size)) {
          throw new Error(`Copied file size does not match metadata: ${row.stored_name}`);
        }

        const digest = sha256(destinationPath);
        files.push({
          storedName: row.stored_name,
          sizeBytes: copiedInfo.size,
          sha256: digest
        });
        totalBytes += copiedInfo.size;
      }

      const manifest = {
        version: 1,
        snapshotId,
        createdAt: new Date().toISOString(),
        databaseBackupPath,
        databaseBackupSha256: options.databaseBackupSha256,
        sourceStoragePath: this.storagePath,
        fileCount: files.length,
        totalBytes,
        files
      };
      const manifestPath = join(snapshotDirectory, "snapshot-manifest.json");
      const temporaryPath = `${manifestPath}.${randomUUID()}.tmp`;
      writeFileSync(temporaryPath, `${JSON.stringify(manifest, null, 2)}\n`, {
        flag: "wx",
        mode: 0o600
      });
      renameSync(temporaryPath, manifestPath);

      return {
        success: true,
        snapshotId,
        directoryPath: snapshotDirectory,
        manifestPath,
        fileCount: files.length,
        totalBytes,
        databaseBackupSha256: options.databaseBackupSha256
      };
    } catch (error) {
      rmSync(snapshotDirectory, { recursive: true, force: true });
      throw error;
    } finally {
      database?.close();
    }
  }



  async uploadSnapshot(options = {}) {
    if (!options.objectStorage || typeof options.objectStorage.putObject !== "function") {
      throw new TypeError("A compatible remote object-storage provider is required.");
    }
    if (typeof options.directoryPath !== "string" || !options.directoryPath.trim()) {
      throw new TypeError("A snapshot directory is required.");
    }
    const directory = resolve(options.directoryPath);
    const verified = this.verifySnapshot(directory);
    const manifest = JSON.parse(readFileSync(join(directory, "snapshot-manifest.json"), "utf8"));
    const uploaded = [];
    for (const file of manifest.files) {
      const path = resolve(directory, file.storedName);
      const bytes = readFileSync(path);
      const result = await options.objectStorage.putObject({
        key: "file-snapshots/" + manifest.snapshotId + "/" + file.storedName,
        body: bytes,
        contentType: "application/octet-stream"
      });
      if (result.sha256 !== file.sha256 || result.sizeBytes !== file.sizeBytes) {
        throw new Error("Tigris file snapshot checksum verification failed: " + file.storedName);
      }
      uploaded.push({ key: result.key, sizeBytes: result.sizeBytes, sha256: result.sha256 });
    }
    const manifestBytes = Buffer.from(JSON.stringify({
      ...manifest,
      remoteDatabaseBackupKey: options.databaseBackupKey ?? null,
      uploadedFiles: uploaded,
      verifiedAt: verified.checkedAt
    }, null, 2) + "\n");
    const manifestResult = await options.objectStorage.putObject({
      key: "file-snapshots/" + manifest.snapshotId + "/snapshot-manifest.json",
      body: manifestBytes,
      contentType: "application/json"
    });
    return {
      success: true,
      provider: "tigris",
      snapshotId: manifest.snapshotId,
      fileCount: uploaded.length,
      totalBytes: uploaded.reduce((sum, item) => sum + item.sizeBytes, 0),
      manifestKey: manifestResult.key,
      uploaded
    };
  }

  restoreSnapshot(options = {}) {
    if (
      typeof options.snapshotDirectory !== "string" ||
      !options.snapshotDirectory.trim()
    ) {
      throw new TypeError("A snapshot directory is required.");
    }
    if (
      typeof options.destinationStoragePath !== "string" ||
      !options.destinationStoragePath.trim()
    ) {
      throw new TypeError("A destination storage directory is required.");
    }

    const snapshotDirectory = resolve(options.snapshotDirectory);
    const destination = resolve(options.destinationStoragePath);
    const parentDirectory = dirname(destination);

    // Verify every source byte and its paired metadata database before writing.
    const verification = this.verifySnapshot(snapshotDirectory);

    const overlaps = (left, right) =>
      left === right || inside(left, right) || inside(right, left);

    if (
      overlaps(destination, this.storagePath) ||
      overlaps(destination, this.backupDirectory) ||
      overlaps(destination, snapshotDirectory)
    ) {
      throw new Error(
        "Restore destination must be separate from source storage and backup paths."
      );
    }

    if (existsSync(destination)) {
      throw new Error("Restore destination already exists.");
    }
    if (!existsSync(parentDirectory)) {
      throw new Error("Restore destination parent directory must already exist.");
    }

    const parentInfo = lstatSync(parentDirectory);
    if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory()) {
      throw new Error("Restore destination parent must be a regular directory.");
    }

    try {
      const realParent = realpathSync(parentDirectory);
      if (realParent !== parentDirectory) {
        throw new Error("Restore destination parent resolves through a symbolic link.");
      }
    } catch (error) {
      throw new Error(
        `Restore destination parent path is invalid: ${error.message}`
      );
    }

    const manifest = JSON.parse(
      readFileSync(join(snapshotDirectory, "snapshot-manifest.json"), "utf8")
    );

    mkdirSync(destination, { recursive: false, mode: 0o700 });

    try {
      for (const file of manifest.files) {
        const sourcePath = resolve(snapshotDirectory, file.storedName);
        const destinationPath = resolve(destination, file.storedName);

        if (
          !inside(snapshotDirectory, sourcePath) ||
          !inside(destination, destinationPath)
        ) {
          throw new Error("A restored file path escaped its configured directory.");
        }

        regularFile(sourcePath, "Snapshot source file");
        copyFileSync(sourcePath, destinationPath, constants.COPYFILE_EXCL);

        const copiedInfo = regularFile(destinationPath, "Restored file");
        if (
          copiedInfo.size !== file.sizeBytes ||
          sha256(destinationPath) !== file.sha256
        ) {
          throw new Error(
            `Restored file failed integrity verification: ${file.storedName}`
          );
        }
      }

      return {
        success: true,
        snapshotId: verification.snapshotId,
        directoryPath: destination,
        fileCount: verification.fileCount,
        totalBytes: verification.totalBytes,
        verified: true,
        restoredAt: new Date().toISOString()
      };
    } catch (error) {
      rmSync(destination, { recursive: true, force: true });
      const failure = new Error(
        `File storage snapshot restoration failed: ${error.message}`
      );
      failure.cause = error;
      throw failure;
    }
  }

  pruneSnapshots(options = {}) {
    if (!Array.isArray(options.retainedSnapshotIds) ||
        options.retainedSnapshotIds.some(id =>
          typeof id !== "string" || !/^[a-f0-9-]{16,64}$/i.test(id)
        )) {
      throw new TypeError("retainedSnapshotIds must be an array of valid snapshot IDs.");
    }

    const root = join(this.backupDirectory, "file-contents");
    if (!existsSync(root)) return { removed: 0 };
    const rootInfo = lstatSync(root);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
      throw new Error("File snapshot root must be a regular directory.");
    }

    const retained = new Set(options.retainedSnapshotIds);
    let removed = 0;
    for (const entry of requireDirectoryEntries(root)) {
      if (!/^[a-f0-9-]{16,64}$/i.test(entry.name) || retained.has(entry.name)) {
        continue;
      }
      const path = join(root, entry.name);
      const info = lstatSync(path);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error("Snapshot retention refused to remove a non-directory entry.");
      }
      rmSync(path, { recursive: true, force: false });
      removed++;
    }
    return { removed };
  }

  verifySnapshot(snapshotDirectory) {
    const directory = resolve(snapshotDirectory);
    if (!inside(this.backupDirectory, directory)) {
      throw new Error("Snapshot directory is outside the configured backup directory.");
    }
    const directoryInfo = lstatSync(directory);
    if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
      throw new Error("Snapshot path must be a regular directory.");
    }
    regularFile(join(directory, "snapshot-manifest.json"), "Snapshot manifest");
    const manifest = JSON.parse(readFileSync(join(directory, "snapshot-manifest.json"), "utf8"));
    if (
      !manifest ||
      manifest.version !== 1 ||
      !Array.isArray(manifest.files) ||
      typeof manifest.snapshotId !== "string" ||
      !/^[a-f0-9-]{16,64}$/i.test(manifest.snapshotId) ||
      basename(directory) !== manifest.snapshotId
    ) {
      throw new Error("File snapshot manifest is invalid.");
    }

    const manifestNames = new Set();
    let expectedTotalBytes = 0;
    for (const file of manifest.files) {
      if (
        !file ||
        typeof file.storedName !== "string" ||
        !STORED_NAME_PATTERN.test(file.storedName) ||
        manifestNames.has(file.storedName) ||
        !Number.isSafeInteger(file.sizeBytes) ||
        file.sizeBytes < 1 ||
        typeof file.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(file.sha256)
      ) {
        throw new Error("File snapshot manifest contains invalid file metadata.");
      }
      manifestNames.add(file.storedName);
      expectedTotalBytes += file.sizeBytes;
      if (!Number.isSafeInteger(expectedTotalBytes)) {
        throw new Error("File snapshot total size is invalid.");
      }
    }

    if (
      manifest.fileCount !== manifest.files.length ||
      manifest.totalBytes !== expectedTotalBytes
    ) {
      throw new Error("File snapshot manifest totals do not match its entries.");
    }

    const expectedEntries = new Set([
      "snapshot-manifest.json",
      ...manifestNames
    ]);
    const directoryEntries = requireDirectoryEntries(directory);
    if (directoryEntries.length !== expectedEntries.size) {
      throw new Error("File snapshot contains unexpected directory entries.");
    }
    for (const entry of directoryEntries) {
      if (!expectedEntries.has(entry.name)) {
        throw new Error("File snapshot contains an unexpected directory entry.");
      }
      const entryPath = join(directory, entry.name);
      const entryInfo = lstatSync(entryPath);
      if (entryInfo.isSymbolicLink() || !entryInfo.isFile()) {
        throw new Error("File snapshot entries must be regular files.");
      }
    }

    const databaseBackupPath = resolve(manifest.databaseBackupPath);
    if (!inside(this.backupDirectory, databaseBackupPath)) {
      throw new Error("Snapshot database backup is outside the configured backup directory.");
    }
    regularFile(databaseBackupPath, "Database backup");
    if (sha256(databaseBackupPath) !== manifest.databaseBackupSha256) {
      throw new Error("Database backup hash verification failed.");
    }

    const database = new DatabaseSync(databaseBackupPath, {
      readOnly: true,
      timeout: 5000
    });
    try {
      const rows = database.prepare(
        "SELECT stored_name, size FROM stored_files ORDER BY stored_name"
      ).all();
      if (rows.length !== manifest.files.length) {
        throw new Error("File snapshot count does not match database metadata.");
      }
      const byName = new Map(manifest.files.map(file => [file.storedName, file]));
      for (const row of rows) {
        const file = byName.get(row.stored_name);
        if (!file || Number(row.size) !== file.sizeBytes) {
          throw new Error("File snapshot metadata does not match database metadata.");
        }
        const filePath = resolve(directory, row.stored_name);
        if (!inside(directory, filePath)) {
          throw new Error("Snapshot file path escaped its directory.");
        }
        const details = regularFile(filePath, "Snapshot file");
        if (details.size !== file.sizeBytes || sha256(filePath) !== file.sha256) {
          throw new Error(`Snapshot file integrity verification failed: ${row.stored_name}`);
        }
      }
    } finally {
      database.close();
    }

    return {
      valid: true,
      snapshotId: manifest.snapshotId,
      fileCount: manifest.fileCount,
      totalBytes: manifest.totalBytes,
      checkedAt: new Date().toISOString()
    };
  }
}
