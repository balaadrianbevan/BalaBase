/*
 * BALABASE REMOTE DATABASE BACKUP SERVICE
 * Publishes verified SQLite backups and restores them from remote object storage.
 * Remote encryption is explicit, authenticated, and fail-closed.
 * FOR THE GLORY OF YAHUAH
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { normalizeObjectKey } from "./object-storage-provider-contract.js";
import { verifySQLiteBackup } from "./database-backup-integrity.js";
import { DatabaseRestoreService } from "./database-restore-service.js";
import { encryptBackupArtifact, decryptBackupArtifact } from "./backup-artifact-encryption.js";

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
const sha256 = value => createHash("sha256").update(value).digest("hex");

export class RemoteDatabaseBackupService {
  constructor({ objectStorage, restoreService = new DatabaseRestoreService(), verifyBackup = verifySQLiteBackup,
    keyPrefix = "balabase/database-backups", clock = () => new Date(), encryptionKey = null,
    encryptionKeyId = null, maxEncryptionBytes = 128 * 1024 * 1024 } = {}) {
    if (!objectStorage || typeof objectStorage.putFile !== "function" ||
        typeof objectStorage.headObject !== "function" || typeof objectStorage.downloadToFile !== "function") {
      throw new TypeError("A remote object storage provider with file upload and download support is required.");
    }
    if (objectStorage.capabilities?.conditionalCreate !== true || objectStorage.capabilities?.sha256Checksums !== true) {
      throw new TypeError("Remote backup storage must guarantee conditional creation and SHA-256 checksums.");
    }
    if (!restoreService || typeof restoreService.restoreDatabase !== "function" ||
        typeof verifyBackup !== "function" || typeof clock !== "function") {
      throw new TypeError("Remote backup verification and restore dependencies are required.");
    }
    if (encryptionKey !== null) {
      if (typeof encryptionKey !== "string" || typeof encryptionKeyId !== "string" ||
          !/^[A-Za-z0-9._-]{1,64}$/.test(encryptionKeyId)) {
        throw new TypeError("Encrypted remote backups require a valid key and non-secret key identifier.");
      }
      encryptBackupArtifact(Buffer.from("BalaBase key validation"), encryptionKey);
    } else if (encryptionKeyId !== null) {
      throw new TypeError("A backup encryption key identifier cannot be configured without its key.");
    }
    if (!Number.isSafeInteger(maxEncryptionBytes) || maxEncryptionBytes < 1) {
      throw new TypeError("maxEncryptionBytes must be a positive safe integer.");
    }
    const cleanPrefix = keyPrefix.replace(/\/$/, "");
    normalizeObjectKey(cleanPrefix);
    this.objectStorage = objectStorage;
    this.restoreService = restoreService;
    this.verifyBackup = verifyBackup;
    this.keyPrefix = cleanPrefix;
    this.clock = clock;
    this.encryptionKey = encryptionKey;
    this.encryptionKeyId = encryptionKeyId;
    this.maxEncryptionBytes = maxEncryptionBytes;
  }

  async publishBackup({ backupPath, backupId, expectedSHA256, expectedSizeBytes, requiredTables } = {}) {
    if (typeof backupPath !== "string" || !backupPath.trim()) throw new TypeError("A local backup path is required.");
    const id = validBackupId(backupId);
    const sourcePath = resolve(backupPath);
    const verification = await this.verifyBackup(sourcePath, { requiredTables });
    if (!verification?.valid || typeof verification.sha256 !== "string" || !Number.isSafeInteger(verification.sizeBytes)) {
      throw new RemoteDatabaseBackupError("Local backup failed SQLite integrity verification.", "LOCAL_BACKUP_INVALID");
    }
    if (expectedSHA256 !== undefined && verification.sha256.toLowerCase() !== validSha(expectedSHA256)) {
      throw new RemoteDatabaseBackupError("Local backup fingerprint does not match the manifest.", "LOCAL_BACKUP_HASH_MISMATCH");
    }
    if (expectedSizeBytes !== undefined && verification.sizeBytes !== expectedSizeBytes) {
      throw new RemoteDatabaseBackupError("Local backup size does not match the manifest.", "LOCAL_BACKUP_SIZE_MISMATCH");
    }
    const encrypted = this.encryptionKey !== null;
    if (encrypted && verification.sizeBytes > this.maxEncryptionBytes) {
      throw new RemoteDatabaseBackupError("Backup exceeds the configured in-memory encryption safety limit.", "BACKUP_ENCRYPTION_SIZE_LIMIT");
    }
    const objectKey = normalizeObjectKey(`${this.keyPrefix}/${id}.sqlite${encrypted ? ".enc" : ""}`);
    let uploadPath = sourcePath;
    let temporaryDirectory;
    let ciphertextSHA256 = null;
    let ciphertextSizeBytes = null;
    try {
      if (encrypted) {
        temporaryDirectory = await mkdtemp(join(tmpdir(), "balabase-encrypted-backup-"));
        const plaintext = await readFile(sourcePath);
        if (plaintext.length !== verification.sizeBytes || sha256(plaintext) !== verification.sha256.toLowerCase()) {
          throw new RemoteDatabaseBackupError("Local backup changed during encryption.", "LOCAL_BACKUP_CHANGED");
        }
        const ciphertext = encryptBackupArtifact(plaintext, this.encryptionKey);
        ciphertextSHA256 = sha256(ciphertext);
        ciphertextSizeBytes = ciphertext.length;
        uploadPath = join(temporaryDirectory, "backup.sqlite.enc");
        await writeFile(uploadPath, ciphertext, { flag: "wx", mode: 0o600 });
      }
      const uploaded = await this.objectStorage.putFile({
        key: objectKey, filePath: uploadPath, ifAbsent: true,
        contentType: encrypted ? "application/vnd.balabase.encrypted-backup+json" : "application/vnd.sqlite3"
      });
      const expectedRemoteSize = encrypted ? ciphertextSizeBytes : verification.sizeBytes;
      const expectedRemoteHash = encrypted ? ciphertextSHA256 : verification.sha256.toLowerCase();
      if (!uploaded || uploaded.size !== expectedRemoteSize || typeof uploaded.checksumSha256 !== "string" ||
          uploaded.checksumSha256.toLowerCase() !== expectedRemoteHash) {
        throw new RemoteDatabaseBackupError("Remote upload did not confirm the backup identity.", "REMOTE_UPLOAD_IDENTITY_MISMATCH");
      }
      const remote = await this.objectStorage.headObject({ key: objectKey });
      if (!remote || remote.size !== expectedRemoteSize || typeof remote.checksumSha256 !== "string" ||
          remote.checksumSha256.toLowerCase() !== expectedRemoteHash) {
        throw new RemoteDatabaseBackupError("Remote backup verification failed after upload.", "REMOTE_BACKUP_VERIFICATION_FAILED");
      }
      const now = this.clock();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new RemoteDatabaseBackupError("Remote backup clock is invalid.", "INVALID_BACKUP_CLOCK");
      }
      return Object.freeze({
        success: true, backupId: id, objectKey, sizeBytes: verification.sizeBytes,
        sha256: verification.sha256.toLowerCase(), uploadChecksumSha256: uploaded.checksumSha256.toLowerCase(),
        ...(encrypted ? {
          encryption: Object.freeze({ format: "balabase-encrypted-backup", version: 1, algorithm: "aes-256-gcm", keyId: this.encryptionKeyId }),
          ciphertextSizeBytes, ciphertextSha256: ciphertextSHA256
        } : {}),
        verifiedAt: now.toISOString()
      });
    } finally {
      if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  async verifyRemoteBackup(remoteReceipt) {
    if (!remoteReceipt || typeof remoteReceipt.objectKey !== "string" ||
        !remoteReceipt.objectKey.startsWith(`${this.keyPrefix}/`)) {
      throw new RemoteDatabaseBackupError("Remote backup receipt is invalid.", "INVALID_REMOTE_BACKUP_RECEIPT");
    }
    const expected = validSha(remoteReceipt.encryption ? remoteReceipt.ciphertextSha256 : remoteReceipt.sha256);
    const expectedSize = remoteReceipt.encryption ? remoteReceipt.ciphertextSizeBytes : remoteReceipt.sizeBytes;
    if (!Number.isSafeInteger(expectedSize) || expectedSize < 1) {
      throw new RemoteDatabaseBackupError("Remote backup size is invalid.", "INVALID_REMOTE_BACKUP_RECEIPT");
    }
    if (remoteReceipt.encryption && (remoteReceipt.encryption.format !== "balabase-encrypted-backup" ||
        remoteReceipt.encryption.version !== 1 || remoteReceipt.encryption.algorithm !== "aes-256-gcm" ||
        typeof remoteReceipt.encryption.keyId !== "string")) {
      throw new RemoteDatabaseBackupError("Remote encryption receipt is invalid.", "INVALID_REMOTE_BACKUP_RECEIPT");
    }
    const objectKey = normalizeObjectKey(remoteReceipt.objectKey);
    const remote = await this.objectStorage.headObject({ key: objectKey });
    const valid = Boolean(remote && remote.size === expectedSize && typeof remote.checksumSha256 === "string" &&
      remote.checksumSha256.toLowerCase() === expected);
    return { valid, objectKey, sizeBytes: remote?.size ?? null, sha256: remote?.checksumSha256 ?? null };
  }

  async restoreBackup({ objectKey, destinationPath, expectedSHA256, remoteReceipt = null,
    confirmOfflineRestore = false, overwrite = false, requiredTables } = {}) {
    if (confirmOfflineRestore !== true) throw new RemoteDatabaseBackupError("Offline restore confirmation is required.", "OFFLINE_CONFIRMATION_REQUIRED");
    const key = normalizeObjectKey(objectKey);
    if (!key.startsWith(`${this.keyPrefix}/`)) throw new RemoteDatabaseBackupError("Remote backup key is outside the configured backup prefix.", "INVALID_REMOTE_BACKUP_KEY");
    if (typeof destinationPath !== "string" || !destinationPath.trim()) throw new TypeError("A restore destination path is required.");
    const expected = validSha(expectedSHA256);
    const encrypted = remoteReceipt?.encryption !== undefined;
    if (encrypted) {
      const metadata = remoteReceipt.encryption;
      const validReceipt = Boolean(
        metadata && metadata.format === "balabase-encrypted-backup" &&
        metadata.version === 1 && metadata.algorithm === "aes-256-gcm" &&
        typeof metadata.keyId === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(metadata.keyId) &&
        remoteReceipt.objectKey === key &&
        typeof remoteReceipt.sha256 === "string" && /^[a-f0-9]{64}$/i.test(remoteReceipt.sha256) &&
        remoteReceipt.sha256.toLowerCase() === expected &&
        Number.isSafeInteger(remoteReceipt.sizeBytes) && remoteReceipt.sizeBytes > 0 &&
        typeof remoteReceipt.ciphertextSha256 === "string" && /^[a-f0-9]{64}$/i.test(remoteReceipt.ciphertextSha256) &&
        Number.isSafeInteger(remoteReceipt.ciphertextSizeBytes) && remoteReceipt.ciphertextSizeBytes > 0
      );
      if (!validReceipt) {
        throw new RemoteDatabaseBackupError("Encrypted backup receipt metadata or identity is invalid.", "INVALID_REMOTE_BACKUP_RECEIPT");
      }
      if (this.encryptionKey === null || metadata.keyId !== this.encryptionKeyId) {
        throw new RemoteDatabaseBackupError("The required backup decryption key is unavailable.", "BACKUP_DECRYPTION_KEY_UNAVAILABLE");
      }
    }
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "balabase-remote-restore-"));
    const downloadedPath = join(temporaryDirectory, encrypted ? "remote-backup.enc" : "remote-backup.sqlite");
    const localBackupPath = encrypted ? join(temporaryDirectory, "decrypted-backup.sqlite") : downloadedPath;
    try {
      let downloaded;
      try {
        downloaded = await this.objectStorage.downloadToFile({
          key, destinationPath: downloadedPath,
          expectedChecksum: encrypted ? validSha(remoteReceipt.ciphertextSha256) : expected
        });
      } catch (error) {
        if (encrypted) {
          throw new RemoteDatabaseBackupError(
            "Encrypted remote artifact failed checksum verification during download.",
            "REMOTE_CIPHERTEXT_VERIFICATION_FAILED"
          );
        }
        throw error;
      }
      if (encrypted) {
        const ciphertext = await readFile(downloadedPath);
        if (ciphertext.length !== remoteReceipt.ciphertextSizeBytes || sha256(ciphertext) !== validSha(remoteReceipt.ciphertextSha256)) {
          throw new RemoteDatabaseBackupError("Encrypted remote artifact checksum verification failed.", "REMOTE_CIPHERTEXT_VERIFICATION_FAILED");
        }
        const plaintext = decryptBackupArtifact(ciphertext, this.encryptionKey);
        if (plaintext.length !== remoteReceipt.sizeBytes || sha256(plaintext) !== expected) {
          throw new RemoteDatabaseBackupError("Decrypted backup does not match its plaintext receipt.", "REMOTE_PLAINTEXT_VERIFICATION_FAILED");
        }
        await writeFile(localBackupPath, plaintext, { flag: "wx", mode: 0o600 });
      }
      const verification = await this.verifyBackup(localBackupPath, { requiredTables });
      if (!verification?.valid || verification.sha256.toLowerCase() !== expected ||
          verification.sizeBytes !== (encrypted ? remoteReceipt.sizeBytes : downloaded.size)) {
        throw new RemoteDatabaseBackupError("Downloaded remote backup failed SQLite integrity or fingerprint verification.", "REMOTE_RESTORE_VERIFICATION_FAILED");
      }
      const restoreResult = await this.restoreService.restoreDatabase({
        backupPath: localBackupPath, destinationPath: resolve(destinationPath),
        expectedSHA256: expected, confirmOfflineRestore: true, overwrite, requiredTables
      });
      const now = this.clock();
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new RemoteDatabaseBackupError("Remote restore clock is invalid.", "INVALID_BACKUP_CLOCK");
      return Object.freeze({
        success: true, objectKey: key, destinationPath: resolve(destinationPath),
        sizeBytes: verification.sizeBytes, sha256: verification.sha256, encrypted,
        committedWriteWatermark: verification.committedWriteWatermark ?? null,
        restoreResult, verifiedAt: now.toISOString()
      });
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
