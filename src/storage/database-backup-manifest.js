/*
 * BALABASE DATABASE BACKUP MANIFEST
 * Version: 1.9.3
 *
 * Provides durable backup metadata,
 * asynchronous SQLite integrity verification,
 * and backup hash validation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { normalizeObjectKey } from "./object-storage-provider-contract.js";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

const MANIFEST_VERSION = 1;

function validDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime());
}

function readJson(path) {
  let parsed;

  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(
      `Unable to read backup manifest: ${error.message}`
    );
  }

  if (
    !parsed ||
    parsed.version !== MANIFEST_VERSION ||
    !Array.isArray(parsed.backups)
  ) {
    throw new Error(
      "Backup manifest has an unsupported or invalid format."
    );
  }

  return parsed;
}

function writeJsonAtomically(path, value) {
  const directory = dirname(path);

  mkdirSync(directory, { recursive: true });

  const temporaryPath =
    `${path}.${randomUUID()}.tmp`;

  let descriptor;

  try {
    descriptor = openSync(
      temporaryPath,
      "wx",
      0o600
    );

    writeFileSync(
      descriptor,
      `${JSON.stringify(value, null, 2)}\n`,
      "utf8"
    );

    fsyncSync(descriptor);
    closeSync(descriptor);

    descriptor = undefined;

    renameSync(temporaryPath, path);
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {}
    }

    try {
      unlinkSync(temporaryPath);
    } catch {}

    throw new Error(
      `Unable to write backup manifest: ${error.message}`
    );
  }
}

export class DatabaseBackupManifest {
  constructor(options = {}) {
    if (
      typeof options.manifestPath !== "string" ||
      options.manifestPath.trim() === ""
    ) {
      throw new TypeError(
        "manifestPath must be a non-empty string."
      );
    }

    this.manifestPath = resolve(options.manifestPath);
  }

  readManifest() {
    if (!existsSync(this.manifestPath)) {
      return {
        version: MANIFEST_VERSION,
        backups: []
      };
    }

    return readJson(this.manifestPath);
  }

  listBackups() {
    const manifest = this.readManifest();

    return [...manifest.backups].sort(
      (a, b) =>
        new Date(b.createdAt) - new Date(a.createdAt)
    );
  }

  async recordBackup(options = {}) {
    if (
      typeof options.backupPath !== "string" ||
      options.backupPath.trim() === ""
    ) {
      throw new TypeError(
        "backupPath must be a non-empty string."
      );
    }

    const backupPath = resolve(options.backupPath);

    const createdAt =
      options.createdAt ?? new Date().toISOString();

    if (!validDate(createdAt)) {
      throw new TypeError(
        "createdAt must be a valid date."
      );
    }

    let fileInfo;

    try {
      fileInfo = lstatSync(backupPath);
    } catch {
      throw new Error("Backup file does not exist.");
    }

    if (
      fileInfo.isSymbolicLink() ||
      !fileInfo.isFile()
    ) {
      throw new Error(
        "Backup path must be a regular, non-symbolic-link file."
      );
    }

    // IMPORTANT: Wait for real SQLite verification.
    const verification =
      await verifySQLiteBackup(backupPath, { requiredTables: options.requiredTables });

    if (!verification.valid) {
      throw new Error(
        "Backup integrity verification failed."
      );
    }

    const manifest = this.readManifest();

    if (
      manifest.backups.some(
        entry => entry.backupPath === backupPath
      )
    ) {
      throw new Error(
        "This backup is already recorded in the manifest."
      );
    }

    const entry = {
      id: randomUUID(),
      backupPath,
      createdAt: new Date(createdAt).toISOString(),
      recordedAt: new Date().toISOString(),
      sizeBytes: verification.sizeBytes,
      sha256: verification.sha256,
      integrityCheck: verification.integrityCheck,
      requiredTables: [...(options.requiredTables ?? ["database_collections", "database_records"])],
      committedWriteWatermark: verification.committedWriteWatermark ?? null,
      sourcePath:
        typeof options.sourcePath === "string"
          ? resolve(options.sourcePath)
          : null
    };

    manifest.backups.push(entry);

    writeJsonAtomically(
      this.manifestPath,
      manifest
    );

    return { ...entry };
  }

  removeBackups(ids) {
    if (
      !Array.isArray(ids) ||
      ids.some(id => typeof id !== "string")
    ) {
      throw new TypeError(
        "ids must be an array of string IDs."
      );
    }

    const idSet = new Set(ids);
    const manifest = this.readManifest();

    const before = manifest.backups.length;

    manifest.backups = manifest.backups.filter(
      entry => !idSet.has(entry.id)
    );

    const removedCount =
      before - manifest.backups.length;

    if (removedCount > 0) {
      writeJsonAtomically(
        this.manifestPath,
        manifest
      );
    }

    return { removedCount };
  }

  recordRemoteBackup(id, remoteBackup) {
    if (typeof id !== "string" || !id.trim()) {
      throw new TypeError("A backup ID is required.");
    }
    if (!remoteBackup || remoteBackup.success !== true ||
        typeof remoteBackup.objectKey !== "string" ||
        typeof remoteBackup.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(remoteBackup.sha256) ||
        !Number.isSafeInteger(remoteBackup.sizeBytes) || remoteBackup.sizeBytes < 1 ||
        !validDate(remoteBackup.verifiedAt)) {
      throw new TypeError("A verified remote backup receipt is required.");
    }
    const objectKey = normalizeObjectKey(remoteBackup.objectKey);
    const manifest = this.readManifest();
    const entry = manifest.backups.find(backup => backup.id === id);
    if (!entry) throw new Error("Backup entry was not found.");
    if (entry.sha256.toLowerCase() !== remoteBackup.sha256.toLowerCase() ||
        entry.sizeBytes !== remoteBackup.sizeBytes) {
      throw new Error("Remote backup identity does not match the local manifest entry.");
    }
    const receipt = {
      objectKey,
      sha256: remoteBackup.sha256.toLowerCase(),
      sizeBytes: remoteBackup.sizeBytes,
      ...(remoteBackup.encryption ? {
        encryption: {
          format: remoteBackup.encryption.format,
          version: remoteBackup.encryption.version,
          algorithm: remoteBackup.encryption.algorithm,
          keyId: remoteBackup.encryption.keyId
        },
        ciphertextSha256: remoteBackup.ciphertextSha256,
        ciphertextSizeBytes: remoteBackup.ciphertextSizeBytes
      } : {}),
      verifiedAt: new Date(remoteBackup.verifiedAt).toISOString()
    };
    if (remoteBackup.encryption &&
        (remoteBackup.encryption.format !== "balabase-encrypted-backup" ||
         remoteBackup.encryption.version !== 1 ||
         remoteBackup.encryption.algorithm !== "aes-256-gcm" ||
         typeof remoteBackup.encryption.keyId !== "string" ||
         !/^[A-Za-z0-9._-]{1,64}$/.test(remoteBackup.encryption.keyId) ||
         !/^[a-f0-9]{64}$/i.test(remoteBackup.ciphertextSha256 ?? "") ||
         !Number.isSafeInteger(remoteBackup.ciphertextSizeBytes) || remoteBackup.ciphertextSizeBytes < 1)) {
      throw new TypeError("Encrypted remote backup receipt is invalid.");
    }
    if (entry.remoteBackup &&
        (entry.remoteBackup.objectKey !== receipt.objectKey ||
         entry.remoteBackup.sha256 !== receipt.sha256 ||
         entry.remoteBackup.sizeBytes !== receipt.sizeBytes ||
         entry.remoteBackup.ciphertextSha256 !== receipt.ciphertextSha256 ||
         entry.remoteBackup.ciphertextSizeBytes !== receipt.ciphertextSizeBytes ||
         JSON.stringify(entry.remoteBackup.encryption ?? null) !== JSON.stringify(receipt.encryption ?? null))) {
      throw new Error("A different remote backup receipt is already recorded.");
    }
    entry.remoteBackup = receipt;
    writeJsonAtomically(this.manifestPath, manifest);
    return { ...entry, remoteBackup: { ...receipt } };
  }

  async verifyEntry(id) {
    if (
      typeof id !== "string" ||
      id.trim() === ""
    ) {
      throw new TypeError(
        "A backup ID is required."
      );
    }

    const entry = this.readManifest().backups.find(
      backup => backup.id === id
    );

    if (!entry) {
      throw new Error(
        "Backup entry was not found."
      );
    }

    // IMPORTANT: Wait for real SQLite verification.
    const verification =
      await verifySQLiteBackup(entry.backupPath, { requiredTables: entry.requiredTables });

    return {
      id: entry.id,
      backupPath: entry.backupPath,
      recordedSHA256: entry.sha256,
      ...verification,
      hashMatches:
        verification.sha256 === entry.sha256
    };
  }
}
