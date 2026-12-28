/*
 * BALABASE TIGRIS REMOTE RESTORE
 * Version: 1.1.0
 * Downloads, verifies and publishes isolated database and file snapshots.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, openSync, writeFileSync, fsyncSync, closeSync, rmSync, realpathSync, linkSync, unlinkSync, mkdirSync } from "node:fs";
import { dirname, resolve, relative, sep, join } from "node:path";
import { verifySQLiteBackup } from "./database-backup-integrity.js";
const inside = (root, path) => { const rel = relative(root, path); return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !rel.startsWith(sep); };
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const UUID_BIN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i;
function validateDestination(destinationPath) {
  if (typeof destinationPath !== "string" || !destinationPath.trim()) throw new TypeError("An isolated restore destination is required.");
  const destination = resolve(destinationPath), parent = dirname(destination);
  if (!existsSync(parent) || existsSync(destination)) throw new Error("Restore parent must exist and destination must not already exist.");
  const parentInfo = lstatSync(parent);
  if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory() || realpathSync(parent) !== parent) throw new Error("Restore parent must be a real, non-symbolic-link directory.");
  return { destination, parent };
}
export class TigrisRemoteRestoreService {
  constructor(options = {}) {
    if (!options.objectStorage || typeof options.objectStorage.getObject !== "function") throw new TypeError("A Tigris object storage provider is required.");
    this.objectStorage = options.objectStorage;
  }
  async restoreDatabase(options = {}) {
    if (typeof options.key !== "string" || !/^database\/[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9._-]+\.sqlite$/.test(options.key)) throw new TypeError("A valid database backup object key is required.");
    if (typeof options.expectedSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(options.expectedSha256)) throw new TypeError("A trusted expected SHA-256 is required.");
    const { destination, parent } = validateDestination(options.destinationPath);
    const maxBytes = options.maxBytes ?? 2 * 1024 * 1024 * 1024;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError("maxBytes must be a positive safe integer.");
    const object = await this.objectStorage.getObject({ key: options.key }), bytes = Buffer.from(object.body), sha256 = digest(bytes);
    if (sha256 !== options.expectedSha256.toLowerCase() || object.sha256 !== sha256) throw new Error("Remote backup SHA-256 verification failed.");
    if (bytes.length === 0 || bytes.length > maxBytes) throw new Error("Remote backup size is outside the permitted restore limit.");
    const temporary = resolve(parent, "." + randomUUID() + ".restore.tmp");
    if (!inside(parent, temporary)) throw new Error("Temporary restore path escaped its parent.");
    let fd;
    try {
      fd = openSync(temporary, "wx", 0o600); writeFileSync(fd, bytes); fsyncSync(fd); closeSync(fd); fd = undefined;
      const verification = await verifySQLiteBackup(temporary, { requiredTables: options.requiredTables });
      if (!verification.valid || verification.sha256 !== sha256) throw new Error("Downloaded SQLite backup failed integrity or schema verification.");
      linkSync(temporary, destination); unlinkSync(temporary);
      return { success: true, provider: "tigris", key: options.key, destinationPath: destination, sizeBytes: bytes.length, sha256, integrityCheck: verification.integrityCheck, requiredTablesPresent: verification.requiredTablesPresent, foreignKeyErrors: verification.foreignKeyErrors, restoredAt: new Date().toISOString(), isolated: true };
    } catch (error) { if (fd !== undefined) try { closeSync(fd); } catch {} rmSync(temporary, { force: true }); throw error; }
  }
  async restoreFileSnapshot(options = {}) {
    if (typeof options.snapshotId !== "string" || !/^[a-f0-9-]{16,64}$/i.test(options.snapshotId)) throw new TypeError("A valid file snapshot ID is required.");
    if (typeof options.databaseBackupKey !== "string" || !/^database\/[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9._-]+\.sqlite$/.test(options.databaseBackupKey)) throw new TypeError("The paired remote database backup key is required.");
    if (typeof options.databaseBackupSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(options.databaseBackupSha256)) throw new TypeError("The paired database backup SHA-256 is required.");
    const { destination, parent } = validateDestination(options.destinationPath);
    const manifestKey = "file-snapshots/" + options.snapshotId + "/snapshot-manifest.json";
    const remoteManifest = await this.objectStorage.getObject({ key: manifestKey });
    const manifestBytes = Buffer.from(remoteManifest.body);
    if (remoteManifest.sha256 !== digest(manifestBytes)) throw new Error("Remote file snapshot manifest checksum verification failed.");
    if (options.expectedManifestSha256 !== undefined) {
      if (typeof options.expectedManifestSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(options.expectedManifestSha256)) throw new TypeError("A trusted file snapshot manifest SHA-256 is required.");
      if (digest(manifestBytes) !== options.expectedManifestSha256.toLowerCase()) throw new Error("Remote file snapshot manifest does not match the trusted backup-set SHA-256.");
    }
    const maxManifestBytes = options.maxManifestBytes ?? 5 * 1024 * 1024;
    if (!Number.isSafeInteger(maxManifestBytes) || maxManifestBytes < 1 || manifestBytes.length > maxManifestBytes) throw new Error("Remote file snapshot manifest exceeds the permitted size.");
    let manifest;
    try { manifest = JSON.parse(manifestBytes.toString("utf8")); } catch { throw new Error("Remote file snapshot manifest is invalid JSON."); }
    if (!manifest || manifest.version !== 1 || manifest.snapshotId !== options.snapshotId || manifest.databaseBackupSha256 !== options.databaseBackupSha256 || manifest.remoteDatabaseBackupKey !== options.databaseBackupKey || !Array.isArray(manifest.files) || !Array.isArray(manifest.uploadedFiles) || manifest.files.length !== manifest.uploadedFiles.length || manifest.fileCount !== manifest.files.length) throw new Error("Remote file snapshot manifest does not match the paired database backup.");
    const entries = new Map();
    for (const file of manifest.files) {
      if (!file || typeof file.storedName !== "string" || !UUID_BIN.test(file.storedName) || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 1 || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(file.sha256) || entries.has(file.storedName)) throw new Error("Remote file snapshot contains invalid file metadata.");
      entries.set(file.storedName, file);
    }
    const total = manifest.files.reduce((sum, file) => sum + file.sizeBytes, 0);
    const maxTotalBytes = options.maxTotalBytes ?? 2 * 1024 * 1024 * 1024;
    const maxFileBytes = options.maxFileBytes ?? 512 * 1024 * 1024;
    if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1 || !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1 || manifest.files.some(file => file.sizeBytes > maxFileBytes) || !Number.isSafeInteger(total) || total > maxTotalBytes || manifest.totalBytes !== total) throw new Error("Remote file snapshot total or per-file size is invalid.");
    const uploaded = new Map(manifest.uploadedFiles.map(item => [item?.key, item]));
    if (uploaded.size !== manifest.files.length) throw new Error("Remote file snapshot contains duplicate or missing upload records.");
    for (const file of manifest.files) {
      const expectedKey = "file-snapshots/" + options.snapshotId + "/" + file.storedName;
      const remote = uploaded.get(expectedKey);
      if (!remote || remote.sha256 !== file.sha256 || remote.sizeBytes !== file.sizeBytes) throw new Error("Remote file snapshot upload manifest is inconsistent.");
    }
    mkdirSync(destination, { recursive: false, mode: 0o700 });
    try {
      for (const file of manifest.files) {
        const key = "file-snapshots/" + options.snapshotId + "/" + file.storedName;
        const object = await this.objectStorage.getObject({ key });
        const bytes = Buffer.from(object.body), sha256 = digest(bytes);
        if (bytes.length !== file.sizeBytes || sha256 !== file.sha256 || object.sha256 !== sha256) throw new Error("Remote file snapshot integrity verification failed: " + file.storedName);
        const output = join(destination, file.storedName);
        if (!inside(destination, output)) throw new Error("A restored file path escaped the isolated destination.");
        let fd;
        try { fd = openSync(output, "wx", 0o600); writeFileSync(fd, bytes); fsyncSync(fd); closeSync(fd); fd = undefined; }
        finally { if (fd !== undefined) closeSync(fd); }
      }
      return { success: true, provider: "tigris", snapshotId: options.snapshotId, destinationPath: destination, fileCount: manifest.fileCount, totalBytes: manifest.totalBytes, databaseBackupKey: options.databaseBackupKey, databaseBackupSha256: options.databaseBackupSha256, verified: true, restoredAt: new Date().toISOString(), isolated: true };
    } catch (error) { rmSync(destination, { recursive: true, force: true }); throw error; }
  }
}
