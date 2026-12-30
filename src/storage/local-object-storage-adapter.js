/*
 * BALABASE LOCAL OBJECT STORAGE ADAPTER
 * Development and single-host provider for the object storage contract.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { mkdir, open, rename, rm, lstat, readdir, realpath, stat, writeFile, link } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { normalizeObjectKey, validateObjectStorageProvider } from "./object-storage-provider-contract.js";

function isWithin(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep));
}

// O_NOFOLLOW prevents reads from following a symlink swapped into an object
// path after the parent-directory checks have completed.
async function readRegularObject(target) {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const handle = await open(target, flags);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error("Object target is not a regular file.");
    const body = await handle.readFile();
    return { info, body };
  } finally {
    await handle.close();
  }
}

export class LocalObjectStorageAdapter {
  constructor({ directory } = {}) {
    if (typeof directory !== "string" || !directory.trim()) throw new TypeError("A local object storage directory is required.");
    this.directory = resolve(directory);
    this.ready = mkdir(this.directory, { recursive: true, mode: 0o700 })
      .then(() => realpath(this.directory)).then(path => { this.root = path; });
    this.capabilities = Object.freeze({ conditionalCreate: true, immutableRetention: false, versionedObjects: false, sha256Checksums: true });
    validateObjectStorageProvider(this, { name: "BalaBase Local Object Storage", capabilities: this.capabilities });
  }

  async pathFor(key, createParents = false) {
    await this.ready;
    normalizeObjectKey(key);
    const segments = key.split("/");
    const target = resolve(this.root, ...segments);
    if (!isWithin(this.root, target)) throw new Error("Object path is outside the storage root.");
    const parent = dirname(target);
    let cursor = this.root;
    for (const segment of segments.slice(0, -1)) {
      cursor = resolve(cursor, segment);
      try {
        const info = await lstat(cursor);
        if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Object path contains an unsafe directory.");
      } catch (error) {
        if (error.code !== "ENOENT" || !createParents) throw error;
        await mkdir(cursor, { mode: 0o700 });
      }
    }
    const actualParent = await realpath(parent);
    if (!isWithin(this.root, actualParent)) throw new Error("Object path escapes the storage root.");
    return target;
  }

  async putObject({ key, body, ifAbsent = false } = {}) {
    if (!Buffer.isBuffer(body) && !(body instanceof Uint8Array)) throw new TypeError("Object body must be a Buffer or Uint8Array.");
    const data = Buffer.from(body);
    const target = await this.pathFor(key, true);
    const temporary = resolve(dirname(target), ".balabase-" + randomUUID() + ".tmp");
    try {
      await writeFile(temporary, data, { flag: "wx", mode: 0o600 });
      if (ifAbsent) {
        try {
          await link(temporary, target);
        } catch (error) {
          if (error.code === "EEXIST") {
            throw Object.assign(new Error("Object already exists."), { code: "OBJECT_ALREADY_EXISTS" });
          }
          throw error;
        }
      } else {
        await rename(temporary, target);
      }
      return { key, size: data.length, checksumSha256: createHash("sha256").update(data).digest("hex") };
    } finally { await rm(temporary, { force: true }).catch(() => {}); }
  }

  async getObject({ key } = {}) {
    const target = await this.pathFor(key);
    try {
      const { body } = await readRegularObject(target);
      return { key, body, checksumSha256: createHash("sha256").update(body).digest("hex") };
    } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }

  async headObject({ key } = {}) {
    const target = await this.pathFor(key);
    try {
      const { info, body } = await readRegularObject(target);
      return { key, size: info.size, lastModified: info.mtime.toISOString(), checksumSha256: createHash("sha256").update(body).digest("hex") };
    } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }

  async deleteObject({ key } = {}) {
    const target = await this.pathFor(key);
    try {
      const info = await lstat(target);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error("Object target is not a regular file.");
      await rm(target);
      return { deleted: true, key };
    } catch (error) { if (error.code === "ENOENT") return { deleted: false, key }; throw error; }
  }

  async listObjects({ prefix = "", limit = 1000 } = {}) {
    await this.ready;
    if (typeof prefix !== "string" || (prefix && normalizeObjectKey(prefix.replace(/\/$/, "")) !== prefix.replace(/\/$/, ""))) throw new TypeError("Object prefix is invalid.");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new TypeError("List limit must be from 1 to 10000.");
    const found = [];
    const walk = async (directory, keyPrefix) => {
      const entries = await readdir(directory, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = resolve(directory, entry.name);
        const key = keyPrefix ? keyPrefix + "/" + entry.name : entry.name;
        if (entry.isDirectory()) {
          // Propagate the limit signal through every recursive directory so
          // the bounded listing never continues collecting extra objects.
          if (await walk(full, key)) return true;
        } else if (entry.isFile() && key.startsWith(prefix)) {
          found.push({ key, size: (await stat(full)).size });
          if (found.length >= limit) return true;
        }
      }
      return false;
    };
    await walk(this.root, "");
    return found.sort((a, b) => a.key.localeCompare(b.key));
  }

  async checkConnection() {
    try { await this.ready; await stat(this.root); return { connected: true }; }
    catch { return { connected: false }; }
  }
}
