/*
 * BALABASE FILE CONTENT BACKUP SERVICE
 * Snapshots only file payloads referenced by a verified metadata database backup.
 * Remote uploads are read-after-write verified; restores are isolated and fail closed.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, writeFileSync
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { verifySQLiteBackup } from "./database-backup-integrity.js";
import { normalizeObjectKey } from "./object-storage-provider-contract.js";

const STORED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i;
const SNAPSHOT_ID = /^[a-f0-9-]{16,64}$/i;
const DEFAULT_REMOTE_PREFIX = "file-snapshots";

function inside(directory, candidate) {
  const rel = relative(directory, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep);
}
function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
function sameFileVersion(left, right) {
  return left.dev === right.dev && left.ino === right.ino &&
    left.size === right.size && left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs;
}
function regularFile(path, label) {
  const info = lstatSync(path);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`${label} must be a regular non-symlink file.`);
  return info;
}
function regularDirectory(path, label, create = false) {
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (info.isSymbolicLink() || !info.isDirectory() || realpathSync(path) !== path) {
    throw new Error(`${label} must be a regular non-symlink directory.`);
  }
  return info;
}
function safeSnapshotId(value) {
  if (typeof value !== "string" || !SNAPSHOT_ID.test(value)) throw new TypeError("A valid snapshot ID is required.");
  return value;
}
async function putAndVerifyObject(objectStorage, key, body, contentType) {
  const expected = Buffer.from(body);
  const expectedHash = sha256(expected);
  let created = false;
  try {
    const result = await objectStorage.putObject({
      key, body: expected, ifAbsent: true, contentType
    });
    created = true;
    const size = result?.size ?? result?.sizeBytes;
    const checksum = result?.checksumSha256 ?? result?.sha256;
    if (size !== expected.length || checksum !== expectedHash) {
      throw new Error(`Remote object upload identity mismatch: ${key}`);
    }
  } catch (error) {
    if (error?.code !== "OBJECT_ALREADY_EXISTS") {
      // A transport error may occur after the provider committed the object.
      // Accept only an exact read-back match; otherwise preserve unknown state.
      const existing = await objectStorage.getObject({ key }).catch(() => null);
      if (!existing?.body || sha256(Buffer.from(existing.body)) !== expectedHash ||
          Buffer.from(existing.body).length !== expected.length) {
        if (created) await objectStorage.deleteObject({ key }).catch(() => null);
        throw error;
      }
    }
  }
  let readback;
  try {
    readback = await objectStorage.getObject({ key });
  } catch (error) {
    if (created) await objectStorage.deleteObject({ key }).catch(() => null);
    throw error;
  }
  const bytes = readback?.body ? Buffer.from(readback.body) : null;
  if (!bytes || bytes.length !== expected.length || sha256(bytes) !== expectedHash) {
    if (created) await objectStorage.deleteObject({ key }).catch(() => null);
    throw new Error(`Remote object read-after-write verification failed: ${key}`);
  }
  return { created, sizeBytes: bytes.length, sha256: expectedHash };
}

function validateRemoteManifest(value, snapshotId) {
  if (!value || value.version !== 1 || value.snapshotId !== snapshotId ||
      !Array.isArray(value.files) || !Number.isSafeInteger(value.fileCount) ||
      value.fileCount !== value.files.length || !Number.isSafeInteger(value.totalBytes) ||
      typeof value.databaseBackupSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(value.databaseBackupSha256) ||
      typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt))) {
    throw new Error("Remote file snapshot manifest is invalid.");
  }
  const seen = new Set();
  let total = 0;
  for (const file of value.files) {
    if (!file || typeof file.storedName !== "string" || !STORED_NAME.test(file.storedName) ||
        seen.has(file.storedName) || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 1 ||
        typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(file.sha256)) {
      throw new Error("Remote file snapshot manifest contains invalid file metadata.");
    }
    seen.add(file.storedName);
    total += file.sizeBytes;
    if (!Number.isSafeInteger(total)) throw new Error("Remote file snapshot total size is invalid.");
  }
  if (total !== value.totalBytes) throw new Error("Remote file snapshot totals do not match.");
  return value;
}

export class DatabaseFileStorageBackupService {
  constructor(options = {}) {
    if (typeof options.storagePath !== "string" || !options.storagePath.trim()) throw new TypeError("storagePath is required.");
    if (typeof options.backupDirectory !== "string" || !options.backupDirectory.trim()) throw new TypeError("backupDirectory is required.");
    this.storagePath = resolve(options.storagePath);
    this.backupDirectory = resolve(options.backupDirectory);
    if (options.copyFile !== undefined && typeof options.copyFile !== "function") throw new TypeError("copyFile must be a function.");
    this.copyFile = options.copyFile ?? copyFileSync;
    this.remotePrefix = options.remotePrefix ?? DEFAULT_REMOTE_PREFIX;
    if (typeof this.remotePrefix !== "string" || !this.remotePrefix.trim()) throw new TypeError("remotePrefix is invalid.");
    this.remotePrefix = this.remotePrefix.replace(/\/$/, "");
    normalizeObjectKey(this.remotePrefix);
    this.snapshotRoot = join(this.backupDirectory, "file-contents");
  }

  async createSnapshot(options = {}) {
    if (typeof options.databaseBackupPath !== "string" || !options.databaseBackupPath.trim()) {
      throw new TypeError("A verified file metadata database backup path is required.");
    }
    const databaseBackupPath = resolve(options.databaseBackupPath);
    const snapshotId = safeSnapshotId(options.snapshotId);
    if (!inside(this.backupDirectory, databaseBackupPath)) throw new Error("Metadata database backup is outside the configured backup directory.");
    regularFile(databaseBackupPath, "Metadata database backup");
    const databaseVerification = await verifySQLiteBackup(databaseBackupPath, { requiredTables: ["stored_files"] });
    if (!databaseVerification.valid) {
      throw new Error("Metadata database backup failed SQLite integrity verification.");
    }
    if (typeof options.databaseBackupSha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(options.databaseBackupSha256) ||
        databaseVerification.sha256.toLowerCase() !== options.databaseBackupSha256.toLowerCase()) {
      throw new Error("Metadata database backup fingerprint does not match the verified manifest entry.");
    }

    regularDirectory(this.storagePath, "File storage root", true);
    regularDirectory(this.backupDirectory, "File backup root", true);

    const snapshotDirectory = join(this.snapshotRoot, snapshotId);
    if (!inside(this.backupDirectory, snapshotDirectory) || existsSync(snapshotDirectory)) {
      throw new Error("File snapshot destination is invalid or already exists.");
    }
    regularDirectory(this.snapshotRoot, "File snapshot root", true);
    mkdirSync(snapshotDirectory, { recursive: false, mode: 0o700 });

    let database;
    try {
      database = new DatabaseSync(databaseBackupPath, { readOnly: true, timeout: 5000 });
      const rows = database.prepare("SELECT stored_name, size FROM stored_files ORDER BY stored_name").all();
      const files = [];
      let totalBytes = 0;
      for (const row of rows) {
        if (typeof row.stored_name !== "string" || !STORED_NAME.test(row.stored_name) ||
            !Number.isSafeInteger(Number(row.size)) || Number(row.size) < 1) {
          throw new Error("File metadata contains an invalid stored file entry.");
        }
        const sourcePath = resolve(this.storagePath, row.stored_name);
        const destinationPath = resolve(snapshotDirectory, row.stored_name);
        if (!inside(this.storagePath, sourcePath) || !inside(snapshotDirectory, destinationPath)) {
          throw new Error("A stored file path escaped its configured directory.");
        }
        const sourceInfo = regularFile(sourcePath, "Stored file");
        if (sourceInfo.size !== Number(row.size)) throw new Error(`Stored file size does not match metadata: ${row.stored_name}`);
        const sourceVersionBefore = lstatSync(sourcePath, { bigint: true });
        this.copyFile(sourcePath, destinationPath);
        const sourceInfoAfterCopy = regularFile(sourcePath, "Stored file");
        const sourceVersionAfterCopy = lstatSync(sourcePath, { bigint: true });
        if (!sameFileVersion(sourceVersionBefore, sourceVersionAfterCopy)) {
          throw new Error(`Stored file changed while its snapshot was being created: ${row.stored_name}`);
        }
        const copiedInfo = regularFile(destinationPath, "Copied stored file");
        const sourceDigest = sha256(readFileSync(sourcePath));
        const sourceVersionAfterHash = lstatSync(sourcePath, { bigint: true });
        if (!sameFileVersion(sourceVersionAfterCopy, sourceVersionAfterHash)) {
          throw new Error(`Stored file changed while its snapshot was being verified: ${row.stored_name}`);
        }
        const digest = sha256(readFileSync(destinationPath));
        if (copiedInfo.size !== Number(row.size)) throw new Error(`Copied file size does not match metadata: ${row.stored_name}`);
        if (sourceDigest !== digest) throw new Error(`Copied file content changed during snapshot creation: ${row.stored_name}`);
        files.push({ storedName: row.stored_name, sizeBytes: copiedInfo.size, sha256: digest });
        totalBytes += copiedInfo.size;
        if (!Number.isSafeInteger(totalBytes)) throw new Error("File snapshot total size is invalid.");
      }
      const manifest = {
        version: 1,
        snapshotId,
        createdAt: new Date().toISOString(),
        databaseBackupPath,
        databaseBackupSha256: databaseVerification.sha256,
        fileCount: files.length,
        totalBytes,
        files
      };
      this.writeManifest(snapshotDirectory, manifest);
      return {
        success: true,
        snapshotId,
        directoryPath: snapshotDirectory,
        manifestPath: join(snapshotDirectory, "snapshot-manifest.json"),
        fileCount: files.length,
        totalBytes,
        databaseBackupSha256: databaseVerification.sha256
      };
    } catch (error) {
      rmSync(snapshotDirectory, { recursive: true, force: true });
      throw error;
    } finally {
      database?.close();
    }
  }

  writeManifest(snapshotDirectory, manifest) {
    const manifestPath = join(snapshotDirectory, "snapshot-manifest.json");
    const temporaryPath = `${manifestPath}.${randomUUID()}.tmp`;
    writeFileSync(temporaryPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temporaryPath, manifestPath);
    return manifestPath;
  }

  async verifySnapshot(snapshotDirectory) {
    const directory = resolve(snapshotDirectory);
    regularDirectory(this.backupDirectory, "File backup root");
    regularDirectory(this.snapshotRoot, "File snapshot root");
    if (!inside(this.backupDirectory, directory) || !inside(this.snapshotRoot, directory)) throw new Error("Snapshot directory is outside the configured backup directory.");
    const directoryInfo = lstatSync(directory);
    if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw new Error("Snapshot path must be a regular directory.");
    const manifestPath = join(directory, "snapshot-manifest.json");
    regularFile(manifestPath, "Snapshot manifest");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    safeSnapshotId(manifest?.snapshotId);
    if (manifest.version !== 1 || basenameOf(directory) !== manifest.snapshotId ||
        !Number.isFinite(Date.parse(manifest.createdAt)) || !Array.isArray(manifest.files)) {
      throw new Error("File snapshot manifest is invalid.");
    }
    if (manifest.fileCount !== manifest.files.length || !Number.isSafeInteger(manifest.totalBytes)) {
      throw new Error("File snapshot manifest totals are invalid.");
    }
    const databaseBackupPath = resolve(manifest.databaseBackupPath);
    if (!inside(this.backupDirectory, databaseBackupPath)) throw new Error("Snapshot database backup is outside the configured backup directory.");
    regularFile(databaseBackupPath, "Metadata database backup");
    const databaseVerification = await verifySQLiteBackup(databaseBackupPath, { requiredTables: ["stored_files"] });
    if (!databaseVerification.valid || databaseVerification.sha256 !== manifest.databaseBackupSha256) {
      throw new Error("Snapshot metadata database backup failed verification.");
    }

    let database;
    try {
      database = new DatabaseSync(databaseBackupPath, { readOnly: true, timeout: 5000 });
      const rows = database.prepare("SELECT stored_name, size FROM stored_files ORDER BY stored_name").all();
      if (rows.length !== manifest.files.length) throw new Error("File snapshot count does not match database metadata.");
      const expected = new Map();
      let totalBytes = 0;
      for (const file of manifest.files) {
        if (!file || typeof file.storedName !== "string" || !STORED_NAME.test(file.storedName) ||
            expected.has(file.storedName) || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 1 ||
            typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(file.sha256)) {
          throw new Error("File snapshot manifest contains invalid file metadata.");
        }
        expected.set(file.storedName, file);
        totalBytes += file.sizeBytes;
        if (!Number.isSafeInteger(totalBytes)) throw new Error("File snapshot total size is invalid.");
      }
      if (totalBytes !== manifest.totalBytes) throw new Error("File snapshot total size does not match its entries.");
      const expectedEntries = new Set(["snapshot-manifest.json", ...expected.keys()]);
      const entries = readdirSync(directory, { withFileTypes: true });
      if (entries.length !== expectedEntries.size) throw new Error("File snapshot contains unexpected directory entries.");
      for (const entry of entries) {
        if (!expectedEntries.has(entry.name)) throw new Error("File snapshot contains an unexpected directory entry.");
        const path = join(directory, entry.name);
        const info = lstatSync(path);
        if (info.isSymbolicLink() || !info.isFile()) throw new Error("Snapshot entries must be regular files.");
      }
      for (const row of rows) {
        const file = expected.get(row.stored_name);
        if (!file || Number(row.size) !== file.sizeBytes) throw new Error("File snapshot metadata does not match database metadata.");
        const filePath = resolve(directory, row.stored_name);
        if (!inside(directory, filePath)) throw new Error("Snapshot file path escaped its directory.");
        const info = regularFile(filePath, "Snapshot file");
        if (info.size !== file.sizeBytes || sha256(readFileSync(filePath)) !== file.sha256) {
          throw new Error(`Snapshot file integrity verification failed: ${row.stored_name}`);
        }
      }
      return {
        valid: true,
        snapshotId: manifest.snapshotId,
        fileCount: manifest.fileCount,
        totalBytes: manifest.totalBytes,
        databaseBackupSha256: manifest.databaseBackupSha256,
        checkedAt: new Date().toISOString()
      };
    } finally {
      database?.close();
    }
  }

  async uploadSnapshot(options = {}) {
    const objectStorage = options.objectStorage;
    if (!objectStorage || typeof objectStorage.putObject !== "function" ||
        typeof objectStorage.getObject !== "function" || typeof objectStorage.deleteObject !== "function") {
      throw new TypeError("A compatible remote object-storage provider is required.");
    }
    const directory = resolve(options.directoryPath ?? "");
    const verification = await this.verifySnapshot(directory);
    const localManifest = JSON.parse(readFileSync(join(directory, "snapshot-manifest.json"), "utf8"));
    const prefix = `${this.remotePrefix}/${localManifest.snapshotId}`;
    const uploadedKeys = [];
    const uploaded = [];
    try {
      for (const file of localManifest.files) {
        const body = readFileSync(join(directory, file.storedName));
        const key = `${prefix}/${file.storedName}`;
        const upload = await putAndVerifyObject(objectStorage, key, body, "application/octet-stream");
        if (upload.created) uploadedKeys.push(key);
        uploaded.push({ key, storedName: file.storedName, sizeBytes: file.sizeBytes, sha256: file.sha256 });
      }
      const remoteDatabaseBackupKey = options.databaseBackupKey ?? null;
      const uploadedFiles = uploaded.map(({ key, sizeBytes, sha256 }) => ({
        key, sizeBytes, sha256
      }));
      const remoteManifest = {
        version: 1,
        snapshotId: localManifest.snapshotId,
        createdAt: localManifest.createdAt,
        databaseBackupKey: remoteDatabaseBackupKey,
        remoteDatabaseBackupKey,
        databaseBackupSha256: localManifest.databaseBackupSha256,
        fileCount: localManifest.fileCount,
        totalBytes: localManifest.totalBytes,
        files: localManifest.files,
        uploadedFiles
      };
      const manifestBody = Buffer.from(`${JSON.stringify(remoteManifest, null, 2)}\n`);
      const manifestKey = `${prefix}/snapshot-manifest.json`;
      const manifestUpload = await putAndVerifyObject(
        objectStorage, manifestKey, manifestBody, "application/json"
      );
      if (manifestUpload.created) uploadedKeys.push(manifestKey);
      return {
        success: true,
        verified: true,
        snapshotId: localManifest.snapshotId,
        manifestKey,
        databaseBackupKey: remoteManifest.databaseBackupKey,
        fileCount: uploaded.length,
        totalBytes: verification.totalBytes,
        uploaded
      };
    } catch (error) {
      await Promise.all(uploadedKeys.map(key => objectStorage.deleteObject({ key }).catch(() => null)));
      throw error;
    }
  }

  async verifyRemoteSnapshot(options = {}) {
    const objectStorage = options.objectStorage;
    const snapshotId = safeSnapshotId(options.snapshotId);
    if (!objectStorage || typeof objectStorage.getObject !== "function") {
      throw new TypeError("A remote object-storage provider is required.");
    }
    const prefix = `${this.remotePrefix}/${snapshotId}`;
    const manifestKey = `${prefix}/snapshot-manifest.json`;
    const response = await objectStorage.getObject({ key: manifestKey });
    if (!response?.body) return { valid: false, reason: "remote-manifest-missing" };
    const manifest = validateRemoteManifest(JSON.parse(Buffer.from(response.body).toString("utf8")), snapshotId);
    if (options.databaseBackupSha256 && manifest.databaseBackupSha256 !== options.databaseBackupSha256) {
      return { valid: false, reason: "database-backup-fingerprint-mismatch" };
    }
    for (const file of manifest.files) {
      const key = `${prefix}/${file.storedName}`;
      // Read and hash actual object bytes. S3-compatible HEAD responses do
      // not consistently expose SHA-256 checksums or a common encoding.
      const object = await objectStorage.getObject({ key });
      if (!object?.body) {
        return { valid: false, reason: `remote-file-missing:${file.storedName}` };
      }
      const bytes = Buffer.from(object.body);
      if (bytes.length !== file.sizeBytes || sha256(bytes) !== file.sha256) {
        return { valid: false, reason: `remote-file-mismatch:${file.storedName}` };
      }
    }
    return { valid: true, snapshotId, fileCount: manifest.fileCount, totalBytes: manifest.totalBytes, manifestKey };
  }

  async restoreRemoteSnapshot(options = {}) {
    const objectStorage = options.objectStorage;
    const snapshotId = safeSnapshotId(options.snapshotId);
    if (!objectStorage || typeof objectStorage.getObject !== "function") throw new TypeError("A remote object-storage provider is required.");
    if (typeof options.databaseBackupPath !== "string" || !options.databaseBackupPath.trim()) throw new TypeError("A restored metadata database backup path is required.");
    if (typeof options.destinationStoragePath !== "string" || !options.destinationStoragePath.trim()) throw new TypeError("A restore destination is required.");
    const databaseBackupPath = resolve(options.databaseBackupPath);
    if (!inside(this.backupDirectory, databaseBackupPath)) throw new Error("Restored metadata backup must be inside the configured backup directory.");
    const databaseVerification = await verifySQLiteBackup(databaseBackupPath, { requiredTables: ["stored_files"] });
    if (!databaseVerification.valid || (options.databaseBackupSha256 && databaseVerification.sha256 !== options.databaseBackupSha256)) {
      throw new Error("Restored metadata database backup failed verification.");
    }
    const prefix = `${this.remotePrefix}/${snapshotId}`;
    const manifestObject = await objectStorage.getObject({ key: `${prefix}/snapshot-manifest.json` });
    if (!manifestObject?.body) throw new Error("Remote file snapshot manifest was not found.");
    const remoteManifest = validateRemoteManifest(JSON.parse(Buffer.from(manifestObject.body).toString("utf8")), snapshotId);
    if (remoteManifest.databaseBackupSha256 !== databaseVerification.sha256) throw new Error("Remote file snapshot does not match the restored metadata database backup.");

    const snapshotDirectory = join(this.snapshotRoot, snapshotId);
    if (existsSync(snapshotDirectory)) throw new Error("Local snapshot destination already exists.");
    regularDirectory(this.snapshotRoot, "File snapshot root", true);
    mkdirSync(snapshotDirectory, { recursive: false, mode: 0o700 });
    try {
      for (const file of remoteManifest.files) {
        const object = await objectStorage.getObject({ key: `${prefix}/${file.storedName}` });
        if (!object?.body) throw new Error(`Remote file object is missing: ${file.storedName}`);
        const body = Buffer.from(object.body);
        if (body.length !== file.sizeBytes || sha256(body) !== file.sha256) {
          throw new Error(`Remote file object failed integrity verification: ${file.storedName}`);
        }
        writeFileSync(join(snapshotDirectory, file.storedName), body, { flag: "wx", mode: 0o600 });
      }
      this.writeManifest(snapshotDirectory, {
        version: 1,
        snapshotId,
        createdAt: remoteManifest.createdAt,
        databaseBackupPath,
        databaseBackupSha256: databaseVerification.sha256,
        fileCount: remoteManifest.fileCount,
        totalBytes: remoteManifest.totalBytes,
        files: remoteManifest.files
      });
      await this.verifySnapshot(snapshotDirectory);
      return this.restoreSnapshot({
        snapshotDirectory,
        destinationStoragePath: options.destinationStoragePath
      });
    } catch (error) {
      rmSync(snapshotDirectory, { recursive: true, force: true });
      throw error;
    }
  }

  pruneSnapshots(options = {}) {
    if (!Array.isArray(options.retainedSnapshotIds) || options.retainedSnapshotIds.some(id => typeof id !== "string" || !SNAPSHOT_ID.test(id))) {
      throw new TypeError("retainedSnapshotIds must be an array of valid snapshot IDs.");
    }
    if (!existsSync(this.snapshotRoot)) return { removed: 0 };
    regularDirectory(this.snapshotRoot, "File snapshot root");
    const retained = new Set(options.retainedSnapshotIds);
    let removed = 0;
    for (const entry of readdirSync(this.snapshotRoot, { withFileTypes: true })) {
      if (!SNAPSHOT_ID.test(entry.name) || retained.has(entry.name)) continue;
      const path = join(this.snapshotRoot, entry.name);
      const entryInfo = lstatSync(path);
      if (entryInfo.isSymbolicLink() || !entryInfo.isDirectory()) throw new Error("Snapshot retention refused to remove a non-directory entry.");
      rmSync(path, { recursive: true, force: false });
      removed += 1;
    }
    return { removed };
  }

  async pruneRemoteSnapshots(options = {}) {
    const objectStorage = options.objectStorage;
    if (!objectStorage || typeof objectStorage.listObjects !== "function" || typeof objectStorage.deleteObject !== "function") {
      throw new TypeError("Remote object storage must support list and delete.");
    }
    if (!Array.isArray(options.retainedSnapshotIds)) throw new TypeError("retainedSnapshotIds must be an array.");
    const retained = new Set(options.retainedSnapshotIds.map(safeSnapshotId));
    // Tigris and other paginated S3 providers expose listAllObjects so
    // retention can prove the listing is complete before deleting anything.
    // Keep compatibility with the original array-returning test/provider contract.
    const objects = typeof objectStorage.listAllObjects === "function"
      ? await objectStorage.listAllObjects({ prefix: this.remotePrefix, maxObjects: 10000 })
      : await objectStorage.listObjects({ prefix: this.remotePrefix, limit: 10000 });
    if (!Array.isArray(objects) || objects.length >= 10000) {
      throw new Error("Remote file snapshot listing is incomplete; retention refused to delete objects.");
    }
    // Validate the entire provider listing before the first deletion. A
    // malformed entry late in the list must not leave retention half-applied.
    const prefix = `${this.remotePrefix}/`;
    const candidates = objects.map(object => {
      if (!object || typeof object.key !== "string" || !object.key.startsWith(prefix)) {
        throw new Error("Remote file snapshot listing contains an invalid object key; retention refused to delete objects.");
      }
      const segments = object.key.slice(prefix.length).split("/");
      if (segments.length < 2 || segments.some(segment =>
        !segment || segment === "." || segment === ".."
      )) {
        throw new Error("Remote file snapshot listing contains an invalid object path; retention refused to delete objects.");
      }
      return { key: object.key, snapshotId: segments[0] };
    });
    const removed = [];
    for (const object of candidates) {
      if (!SNAPSHOT_ID.test(object.snapshotId) || retained.has(object.snapshotId)) continue;
      await objectStorage.deleteObject({ key: object.key });
      removed.push(object.key);
    }
    return { removed: removed.length, keys: removed };
  }

  async restoreSnapshot(options = {}) {
    if (typeof options.snapshotDirectory !== "string" || !options.snapshotDirectory.trim() ||
        typeof options.destinationStoragePath !== "string" || !options.destinationStoragePath.trim()) {
      throw new TypeError("Snapshot and destination storage directories are required.");
    }
    const snapshotDirectory = resolve(options.snapshotDirectory);
    const destination = resolve(options.destinationStoragePath);
    const parentDirectory = dirname(destination);
    const verification = await this.verifySnapshot(snapshotDirectory);
    const overlaps = (left, right) => left === right || inside(left, right) || inside(right, left);
    if (overlaps(destination, this.storagePath) || overlaps(destination, this.backupDirectory) || overlaps(destination, snapshotDirectory)) {
      throw new Error("Restore destination must be separate from source storage and backup paths.");
    }
    if (existsSync(destination)) throw new Error("Restore destination already exists.");
    if (!existsSync(parentDirectory)) throw new Error("Restore destination parent directory must already exist.");
    const parentInfo = lstatSync(parentDirectory);
    if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory() || realpathSync(parentDirectory) !== parentDirectory) {
      throw new Error("Restore destination parent must be a regular non-symlink directory.");
    }
    const manifest = JSON.parse(readFileSync(join(snapshotDirectory, "snapshot-manifest.json"), "utf8"));
    mkdirSync(destination, { recursive: false, mode: 0o700 });
    try {
      for (const file of manifest.files) {
        const sourcePath = resolve(snapshotDirectory, file.storedName);
        const destinationPath = resolve(destination, file.storedName);
        if (!inside(snapshotDirectory, sourcePath) || !inside(destination, destinationPath)) throw new Error("A restored file path escaped its configured directory.");
        regularFile(sourcePath, "Snapshot source file");
        copyFileSync(sourcePath, destinationPath);
        const copied = regularFile(destinationPath, "Restored file");
        if (copied.size !== file.sizeBytes || sha256(readFileSync(destinationPath)) !== file.sha256) {
          throw new Error(`Restored file failed integrity verification: ${file.storedName}`);
        }
      }
      return { success: true, snapshotId: verification.snapshotId, directoryPath: destination, fileCount: verification.fileCount, totalBytes: verification.totalBytes, verified: true, restoredAt: new Date().toISOString() };
    } catch (error) {
      rmSync(destination, { recursive: true, force: true });
      throw error;
    }
  }

  async findLatestSnapshot() {
    if (!existsSync(this.snapshotRoot)) return null;
    const candidates = readdirSync(this.snapshotRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && SNAPSHOT_ID.test(entry.name))
      .map(entry => join(this.snapshotRoot, entry.name));
    const valid = [];
    for (const directory of candidates) {
      try {
        const result = await this.verifySnapshot(directory);
        const manifest = JSON.parse(readFileSync(join(directory, "snapshot-manifest.json"), "utf8"));
        valid.push({ directoryPath: directory, createdAt: manifest.createdAt, ...result });
      } catch {}
    }
    valid.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return valid[0] ?? null;
  }
}

function basenameOf(path) {
  return path.slice(path.lastIndexOf(sep) + 1);
}
