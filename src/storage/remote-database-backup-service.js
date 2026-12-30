/*
 * BALABASE REMOTE DATABASE BACKUP SERVICE
 * Publishes verified SQLite backups and restores them from remote object storage.
 * No provider credentials or remote resources are configured here.
 * FOR THE GLORY OF YAHUAH
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeObjectKey } from "./object-storage-provider-contract.js";
import { verifySQLiteBackup } from "./database-backup-integrity.js";
import { DatabaseRestoreService } from "./database-restore-service.js";

export class RemoteDatabaseBackupError extends Error {
  constructor(message, code = "REMOTE_DATABASE_BACKUP_ERROR") {
    super(message); this.name = "RemoteDatabaseBackupError"; this.code = code;
  }
}
function validBackupId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new RemoteDatabaseBackupError("Backup ID is invalid.", "INVALID_BACKUP_ID");
  }
  return value;
}
function validSha(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new RemoteDatabaseBackupError("Backup SHA-256 fingerprint is required.", "INVALID_BACKUP_SHA256");
  }
  return value.toLowerCase();
}
export class RemoteDatabaseBackupService {
  constructor({ objectStorage, restoreService = new DatabaseRestoreService(), verifyBackup = verifySQLiteBackup, keyPrefix = "balabase/database-backups", clock = () => new Date() } = {}) {
    if (!objectStorage || typeof objectStorage.putFile !== "function" ||
        typeof objectStorage.headObject !== "function" ||
        typeof objectStorage.downloadToFile !== "function") {
      throw new TypeError("A remote object storage provider with file upload and download support is required.");
    }
    if (objectStorage.capabilities?.conditionalCreate !== true ||
        objectStorage.capabilities?.sha256Checksums !== true) {
      throw new TypeError("Remote backup storage must guarantee conditional creation and SHA-256 checksums.");
    }
    if (!restoreService || typeof restoreService.restoreDatabase !== "function" ||
        typeof verifyBackup !== "function" || typeof clock !== "function") {
      throw new TypeError("Remote backup verification and restore dependencies are required.");
    }
    const cleanPrefix = keyPrefix.replace(/\/$/, "");
    normalizeObjectKey(cleanPrefix);
    this.objectStorage = objectStorage;
    this.restoreService = restoreService;
    this.verifyBackup = verifyBackup;
    this.keyPrefix = cleanPrefix;
    this.clock = clock;
  }

  async publishBackup({ backupPath, backupId, expectedSHA256, expectedSizeBytes, requiredTables } = {}) {
    if (typeof backupPath !== "string" || !backupPath.trim()) throw new TypeError("A local backup path is required.");
    const id = validBackupId(backupId);
    const verification = await this.verifyBackup(resolve(backupPath), { requiredTables });
    if (!verification?.valid || typeof verification.sha256 !== "string" || !Number.isSafeInteger(verification.sizeBytes)) {
      throw new RemoteDatabaseBackupError("Local backup failed SQLite integrity verification.", "LOCAL_BACKUP_INVALID");
    }
    if (expectedSHA256 !== undefined && verification.sha256.toLowerCase() !== validSha(expectedSHA256)) {
      throw new RemoteDatabaseBackupError("Local backup fingerprint does not match the manifest.", "LOCAL_BACKUP_HASH_MISMATCH");
    }
    if (expectedSizeBytes !== undefined && verification.sizeBytes !== expectedSizeBytes) {
      throw new RemoteDatabaseBackupError("Local backup size does not match the manifest.", "LOCAL_BACKUP_SIZE_MISMATCH");
    }
    const objectKey = normalizeObjectKey(`${this.keyPrefix}/${id}.sqlite`);
    const uploaded = await this.objectStorage.putFile({
      key: objectKey, filePath: resolve(backupPath), ifAbsent: true,
      contentType: "application/vnd.sqlite3"
    });
    if (!uploaded || uploaded.size !== verification.sizeBytes ||
        typeof uploaded.checksumSha256 !== "string" ||
        uploaded.checksumSha256.toLowerCase() !== verification.sha256.toLowerCase()) {
      throw new RemoteDatabaseBackupError("Remote upload did not confirm the local backup identity.", "REMOTE_UPLOAD_IDENTITY_MISMATCH");
    }
    const remote = await this.objectStorage.headObject({ key: objectKey });
    if (!remote || remote.size !== verification.sizeBytes ||
        typeof remote.checksumSha256 !== "string" ||
        remote.checksumSha256.toLowerCase() !== verification.sha256.toLowerCase()) {
      throw new RemoteDatabaseBackupError("Remote backup verification failed after upload.", "REMOTE_BACKUP_VERIFICATION_FAILED");
    }
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new RemoteDatabaseBackupError("Remote backup clock is invalid.", "INVALID_BACKUP_CLOCK");
    }
    return Object.freeze({
      success: true, backupId: id, objectKey, sizeBytes: verification.sizeBytes,
      sha256: verification.sha256, uploadChecksumSha256: uploaded.checksumSha256,
      verifiedAt: now.toISOString()
    });
  }

  async verifyRemoteBackup(remoteReceipt) {
    if (!remoteReceipt || typeof remoteReceipt.objectKey !== "string" ||
        !remoteReceipt.objectKey.startsWith(`${this.keyPrefix}/`)) {
      throw new RemoteDatabaseBackupError("Remote backup receipt is invalid.", "INVALID_REMOTE_BACKUP_RECEIPT");
    }
    const expected = validSha(remoteReceipt.sha256);
    if (!Number.isSafeInteger(remoteReceipt.sizeBytes) || remoteReceipt.sizeBytes < 1) {
      throw new RemoteDatabaseBackupError("Remote backup size is invalid.", "INVALID_REMOTE_BACKUP_RECEIPT");
    }
    const objectKey = normalizeObjectKey(remoteReceipt.objectKey);
    const remote = await this.objectStorage.headObject({ key: objectKey });
    const valid = Boolean(remote &&
      remote.size === remoteReceipt.sizeBytes &&
      typeof remote.checksumSha256 === "string" &&
      remote.checksumSha256.toLowerCase() === expected);
    return {
      valid, objectKey,
      sizeBytes: remote?.size ?? null,
      sha256: remote?.checksumSha256 ?? null
    };
  }

  async restoreBackup({ objectKey, destinationPath, expectedSHA256, confirmOfflineRestore = false, overwrite = false, requiredTables } = {}) {
    if (confirmOfflineRestore !== true) throw new RemoteDatabaseBackupError("Offline restore confirmation is required.", "OFFLINE_CONFIRMATION_REQUIRED");
    const key = normalizeObjectKey(objectKey);
    if (!key.startsWith(`${this.keyPrefix}/`)) throw new RemoteDatabaseBackupError("Remote backup key is outside the configured backup prefix.", "INVALID_REMOTE_BACKUP_KEY");
    if (typeof destinationPath !== "string" || !destinationPath.trim()) throw new TypeError("A restore destination path is required.");
    const expected = validSha(expectedSHA256);
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "balabase-remote-restore-"));
    const localBackupPath = join(temporaryDirectory, "remote-backup.sqlite");
    try {
      const downloaded = await this.objectStorage.downloadToFile({
        key, destinationPath: localBackupPath, expectedChecksum: expected
      });
      const verification = await this.verifyBackup(localBackupPath, { requiredTables });
      if (!verification?.valid || verification.sha256.toLowerCase() !== expected ||
          verification.sizeBytes !== downloaded.size) {
        throw new RemoteDatabaseBackupError("Downloaded remote backup failed SQLite integrity or fingerprint verification.", "REMOTE_RESTORE_VERIFICATION_FAILED");
      }
      const restoreResult = await this.restoreService.restoreDatabase({
        backupPath: localBackupPath,
        destinationPath: resolve(destinationPath),
        expectedSHA256: expected,
        confirmOfflineRestore: true,
        overwrite,
        requiredTables
      });
      const now = this.clock();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new RemoteDatabaseBackupError("Remote restore clock is invalid.", "INVALID_BACKUP_CLOCK");
      return Object.freeze({
        success: true, objectKey: key, destinationPath: resolve(destinationPath),
        sizeBytes: verification.sizeBytes, sha256: verification.sha256,
        committedWriteWatermark: verification.committedWriteWatermark ?? null,
        restoreResult, verifiedAt: now.toISOString()
      });
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
