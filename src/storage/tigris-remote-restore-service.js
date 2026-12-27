/*
 * BALABASE TIGRIS REMOTE DATABASE RESTORE
 * Version: 1.0.0
 * Downloads, hashes and SQLite-verifies before isolated publication.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, rmSync, realpathSync } from "node:fs";
import { dirname, resolve, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { verifySQLiteBackup } from "./database-backup-integrity.js";

const inside = (root, path) => { const rel = relative(root, path); return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !rel.startsWith(sep); };
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export class TigrisRemoteRestoreService {
  constructor(options = {}) {
    if (!options.objectStorage || typeof options.objectStorage.getObject !== "function") throw new TypeError("A Tigris object storage provider is required.");
    this.objectStorage = options.objectStorage;
  }
  async restoreDatabase(options = {}) {
    if (typeof options.key !== "string" || !/^database\/[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9._-]+\.sqlite$/.test(options.key)) throw new TypeError("A valid database backup object key is required.");
    if (typeof options.expectedSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(options.expectedSha256)) throw new TypeError("A trusted expected SHA-256 is required.");
    if (typeof options.destinationPath !== "string" || !options.destinationPath.trim()) throw new TypeError("An isolated restore destination is required.");
    const destination = resolve(options.destinationPath);
    const parent = dirname(destination);
    if (!existsSync(parent) || existsSync(destination)) throw new Error("Restore parent must exist and destination must not already exist.");
    const parentInfo = lstatSync(parent);
    if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory() || realpathSync(parent) !== parent) throw new Error("Restore parent must be a real, non-symbolic-link directory.");
    const object = await this.objectStorage.getObject({ key: options.key });
    const bytes = Buffer.from(object.body);
    const sha256 = digest(bytes);
    if (sha256 !== options.expectedSha256.toLowerCase() || object.sha256 !== sha256) throw new Error("Remote backup SHA-256 verification failed.");
    if (bytes.length === 0 || bytes.length > (options.maxBytes ?? 2 * 1024 * 1024 * 1024)) throw new Error("Remote backup size is outside the permitted restore limit.");
    const temporary = resolve(parent, "." + randomUUID() + ".restore.tmp");
    if (!inside(parent, temporary)) throw new Error("Temporary restore path escaped its parent.");
    let fd;
    try {
      fd = openSync(temporary, "wx", 0o600);
      writeFileSync(fd, bytes);
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
      const verification = await verifySQLiteBackup(temporary, { requiredTables: options.requiredTables });
      if (!verification.valid || verification.sha256 !== sha256) throw new Error("Downloaded SQLite backup failed integrity or schema verification.");
      // Exclusive hard-link publication prevents overwriting an existing destination.
      const { linkSync, unlinkSync } = await import("node:fs");
      linkSync(temporary, destination);
      unlinkSync(temporary);
      return { success: true, provider: "tigris", key: options.key, destinationPath: destination, sizeBytes: bytes.length, sha256, integrityCheck: verification.integrityCheck, requiredTablesPresent: verification.requiredTablesPresent, foreignKeyErrors: verification.foreignKeyErrors, restoredAt: new Date().toISOString(), isolated: true };
    } catch (error) {
      if (fd !== undefined) try { closeSync(fd); } catch {}
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}
