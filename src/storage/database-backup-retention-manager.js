import {
  existsSync,
  lstatSync,
  unlinkSync
} from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { normalizeObjectKey } from "./object-storage-provider-contract.js";

function isInsideDirectory(directory, filePath) {
  const relativePath = relative(directory, filePath);
  return (
    relativePath !== "" &&
    !relativePath.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
    relativePath !== ".." &&
    !isAbsolute(relativePath)
  );
}

export class DatabaseBackupRetentionManager {
  constructor(options = {}) {
    if (!options.manifest || typeof options.manifest.listBackups !== "function" ||
        typeof options.manifest.removeBackups !== "function") {
      throw new TypeError("A valid backup manifest is required.");
    }
    if (typeof options.backupDirectory !== "string" || options.backupDirectory.trim() === "") {
      throw new TypeError("backupDirectory must be a non-empty string.");
    }
    if (options.remoteStorage !== undefined && options.remoteStorage !== null &&
        typeof options.remoteStorage.deleteObject !== "function") {
      throw new TypeError("remoteStorage must provide deleteObject.");
    }
    this.manifest = options.manifest;
    this.backupDirectory = resolve(options.backupDirectory);
    this.remoteStorage = options.remoteStorage ?? null;
  }

  #plan(options = {}) {
    const keepLast = options.keepLast ?? 10;
    const maxAgeDays = options.maxAgeDays ?? 30;
    const now = options.now ? new Date(options.now) : new Date();
    if (!Number.isInteger(keepLast) || keepLast < 0) throw new TypeError("keepLast must be a non-negative integer.");
    if (typeof maxAgeDays !== "number" || !Number.isFinite(maxAgeDays) || maxAgeDays < 0) {
      throw new TypeError("maxAgeDays must be a non-negative finite number.");
    }
    if (!Number.isFinite(now.getTime())) throw new TypeError("now must be a valid date.");

    const entries = this.manifest.listBackups()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const cutoff = now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000;
    const removeEntries = [];
    const keepEntries = [];
    for (const entry of entries) {
      if (!entry || typeof entry.id !== "string" || typeof entry.backupPath !== "string" ||
          !Number.isFinite(new Date(entry.createdAt).getTime())) {
        throw new Error("The backup manifest contains an invalid entry.");
      }
      const backupPath = resolve(entry.backupPath);
      if (!isInsideDirectory(this.backupDirectory, backupPath)) {
        throw new Error("Retention refused to process a backup outside the configured directory.");
      }
      if (keepEntries.length < keepLast && new Date(entry.createdAt).getTime() >= cutoff) {
        keepEntries.push(entry);
      } else {
        removeEntries.push({ ...entry, backupPath });
      }
    }
    return { entries, keepEntries, removeEntries };
  }

  #apply(plan, removedRemoteObjects = []) {
    const removedFiles = [];
    const missingFiles = [];
    for (const entry of plan.removeEntries) {
      if (!existsSync(entry.backupPath)) {
        missingFiles.push(entry.backupPath);
        continue;
      }
      const info = lstatSync(entry.backupPath);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error(`Retention refused to delete a non-regular backup file: ${entry.backupPath}`);
      }
      unlinkSync(entry.backupPath);
      removedFiles.push(entry.backupPath);
    }
    const removedIds = plan.removeEntries.map(entry => entry.id);
    const manifestResult = this.manifest.removeBackups(removedIds);
    return {
      success: true,
      examined: plan.entries.length,
      retained: plan.keepEntries.length,
      removed: manifestResult.removedCount,
      removedFiles,
      missingFiles,
      removedRemoteObjects
    };
  }

  prune(options = {}) {
    const plan = this.#plan(options);
    if (plan.removeEntries.some(entry => entry.remoteBackup)) {
      throw new Error("Remote backup objects must be deleted before pruning their manifest entries.");
    }
    return this.#apply(plan);
  }

  async pruneWithRemote(options = {}) {
    const plan = this.#plan(options);
    const remoteEntries = plan.removeEntries.filter(entry => entry.remoteBackup);
    if (remoteEntries.length && !this.remoteStorage) {
      throw new Error("Remote object storage is required to prune remote backup receipts.");
    }
    const removedRemoteObjects = [];
    for (const entry of remoteEntries) {
      const objectKey = normalizeObjectKey(entry.remoteBackup.objectKey);
      const result = await this.remoteStorage.deleteObject({ key: objectKey });
      if (result?.deleted === false) {
        throw new Error("Remote backup deletion was not confirmed.");
      }
      removedRemoteObjects.push(objectKey);
    }
    return this.#apply(plan, removedRemoteObjects);
  }
}
