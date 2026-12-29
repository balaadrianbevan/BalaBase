/*
 * BALABASE FILE STORAGE ENGINE
 * Module: Independent Project File Storage
 * Version: 1.2.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 * Runtime: Node.js 22.13+
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "./sqlite-committed-write-operation.js";

import {
  mkdir,
  writeFile,
  readFile,
  rename,
  unlink
} from "node:fs/promises";

import { mkdirSync } from "node:fs";

import {
  dirname,
  resolve,
  join
} from "node:path";

export const MAX_FILE_SIZE = 10 * 1024 * 1024;

const STORED_FILENAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i;

export class BalaBaseFileStorage {
  constructor(options = {}) {
    this.metadataStore = options.metadataStore || null;
    this.contentStore = options.contentStore || null;
    if (this.contentStore && (
      typeof this.contentStore.putObject !== "function" ||
      typeof this.contentStore.getObject !== "function" ||
      typeof this.contentStore.deleteObject !== "function"
    )) throw new TypeError("A compatible remote file content store is required.");

    this.databasePath =
      options.databasePath ||
      "./data/balabase-files.sqlite";

    this.storagePath = resolve(
      options.storagePath ||
      "./data/balabase-files"
    );

    if (!this.metadataStore && (
      typeof this.databasePath !== "string" ||
      !this.databasePath.trim()
    )) {
      throw new Error("A valid database path is required.");
    }

    if (!this.metadataStore) {
      mkdirSync(dirname(resolve(this.databasePath)), {
        recursive: true
      });
      this.database = new DatabaseSync(this.databasePath);
      this.database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS stored_files (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        original_name TEXT NOT NULL,
        stored_name TEXT NOT NULL UNIQUE,
        content_type TEXT NOT NULL,
        size INTEGER NOT NULL CHECK(size > 0),
        created_at TEXT NOT NULL,
        content_sha256 TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_stored_files_project
      ON stored_files(owner_id, project_id);

      CREATE INDEX IF NOT EXISTS idx_stored_files_owner
      ON stored_files(owner_id);
    `);
      const storedFileColumns = this.database.prepare("PRAGMA table_info(stored_files)").all();
      if (!storedFileColumns.some(column => column.name === "content_sha256")) {
        this.database.exec("ALTER TABLE stored_files ADD COLUMN content_sha256 TEXT");
      }
      this.watermark = new SQLiteCommittedWriteWatermark(this.database);
    }
  }

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 128
    ) {
      throw new Error(`Invalid ${label}.`);
    }

    return value.trim();
  }

  sanitizeFilename(value) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 255
    ) {
      throw new Error("Invalid file name.");
    }

    const cleaned = value
      .replace(/\\/g, "/")
      .split("/")
      .pop()
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .replace(/[<>:"|?*]/g, "_")
      .trim();

    if (
      !cleaned ||
      cleaned === "." ||
      cleaned === ".." ||
      cleaned.length > 255
    ) {
      throw new Error("Invalid file name.");
    }

    return cleaned;
  }

  validateContentType(value) {
    if (
      typeof value !== "string" ||
      value.length > 150 ||
      !/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(value)
    ) {
      return "application/octet-stream";
    }

    return value.toLowerCase();
  }

  validateStoredName(value) {
    if (
      typeof value !== "string" ||
      !STORED_FILENAME_PATTERN.test(value)
    ) {
      throw new Error("Invalid internal storage filename.");
    }

    return value;
  }

  getStoredPath(storedName) {
    const safeName = this.validateStoredName(storedName);

    return join(this.storagePath, safeName);
  }

  mapFile(row) {
    if (!row) return null;

    /*
     * Internal storage filenames are deliberately excluded.
     * Only public file metadata is returned.
     */
    return {
      id: row.id,
      ownerId: row.owner_id,
      projectId: row.project_id,
      name: row.original_name,
      contentType: row.content_type,
      size: row.size,
      createdAt: row.created_at
    };
  }

  async upload({
    ownerId,
    projectId,
    filename,
    contentType,
    data,
    deferMetadataCommit = false
  }) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    const originalName = this.sanitizeFilename(filename);

    if (!Buffer.isBuffer(data)) {
      throw new Error("File data must be a Buffer.");
    }

    if (data.length === 0) {
      throw new Error("Empty files are not accepted.");
    }

    if (data.length > MAX_FILE_SIZE) {
      throw new Error("File exceeds the 10 MB limit.");
    }

    const id = randomUUID();
    const storedName = `${randomUUID()}.bin`;

    const finalPath = this.getStoredPath(storedName);

    const temporaryPath = join(
      this.storagePath,
      `${randomUUID()}.tmp`
    );

    const now = new Date().toISOString();

    let fileWritten = false;
    let remoteObjectWritten = false;
    let remoteObject = null;
    const normalizedContentType = this.validateContentType(contentType);
    const contentSha256 = createHash("sha256").update(data).digest("hex");

    try {
      if (this.contentStore) {
        // Remote content is authoritative; do not depend on ephemeral local disk.
        remoteObject = await this.contentStore.putObject({
          storedName,
          body: data,
          contentType: normalizedContentType
        });
        if (remoteObject?.sha256 && remoteObject.sha256 !== contentSha256) {
          throw new Error("Remote file content checksum does not match the uploaded bytes.");
        }
        remoteObjectWritten = true;
      } else {
        await mkdir(this.storagePath, {
          recursive: true,
          mode: 0o700
        });
        await writeFile(temporaryPath, data, {
          flag: "wx",
          mode: 0o600
        });
        await rename(temporaryPath, finalPath);
        fileWritten = true;
      }

      if (deferMetadataCommit) {
        if (this.metadataStore) {
          throw new Error("Deferred metadata commits are only supported by the shared SQLite file store.");
        }
        return {
          id, ownerId, projectId, name: originalName,
          contentType: normalizedContentType, size: data.length,
          createdAt: now, storedName, contentSha256,
          pendingMetadataCommit: true
        };
      }

      if (this.metadataStore) {
        return await this.metadataStore.insertFile({
          id, ownerId, projectId, originalName, storedName,
          contentType: normalizedContentType,
          size: data.length, createdAt: now,
          contentSha256
        });
      }

      runSQLiteCommittedWrite(this.database, this.watermark, () =>
        this.database.prepare(`
          INSERT INTO stored_files (
            id, owner_id, project_id, original_name, stored_name,
            content_type, size, created_at, content_sha256
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, ownerId, projectId, originalName, storedName,
          normalizedContentType, data.length, now, contentSha256)
      );

      return this.getFile(ownerId, projectId, id);

    } catch (error) {
      await unlink(temporaryPath).catch(() => {});
      if (remoteObjectWritten) {
        await this.contentStore.deleteObject({ storedName }).catch(() => {});
      }

      if (fileWritten) {
        await unlink(finalPath).catch(() => {});
      }

      throw error;
    }
  }

  getFile(ownerId, projectId, fileId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    fileId = this.validateId(fileId, "file ID");

    if (this.metadataStore) {
      return this.metadataStore.getFile(ownerId, projectId, fileId);
    }

    const row = this.database.prepare(`
      SELECT id, owner_id, project_id, original_name, content_type, size, created_at
      FROM stored_files
      WHERE id = ? AND owner_id = ? AND project_id = ?
    `).get(fileId, ownerId, projectId);

    return this.mapFile(row);
  }

  listFiles(ownerId, projectId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    if (this.metadataStore) {
      return this.metadataStore.listFiles(ownerId, projectId);
    }

    const rows = this.database.prepare(`
      SELECT id, owner_id, project_id, original_name, content_type, size, created_at
      FROM stored_files
      WHERE owner_id = ? AND project_id = ?
      ORDER BY created_at DESC, id DESC
    `).all(ownerId, projectId);

    return rows.map(row => this.mapFile(row));
  }

  async download(ownerId, projectId, fileId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    fileId = this.validateId(fileId, "file ID");

    const row = this.metadataStore
      ? await this.metadataStore.getFileWithStoredName(ownerId, projectId, fileId)
      : this.database.prepare(`
          SELECT id, owner_id, project_id, original_name, content_type,
            size, created_at, stored_name, content_sha256
          FROM stored_files
          WHERE id = ? AND owner_id = ? AND project_id = ?
        `).get(fileId, ownerId, projectId);

    if (!row) {
      return null;
    }

    const storedName = row.storedName || row.stored_name;
    const path = this.getStoredPath(storedName);
    const data = this.contentStore
      ? await this.contentStore.getObject({ storedName })
      : await readFile(path);
    if (!Buffer.isBuffer(data) || data.length !== Number(row.size)) {
      throw new Error("Stored file content failed size verification.");
    }
    if (row.content_sha256) {
      const actualSha256 = createHash("sha256").update(data).digest("hex");
      if (actualSha256 !== row.content_sha256) {
        throw new Error("Stored file content failed SHA-256 verification.");
      }
    }

    return {
      file: this.metadataStore ? {
        id: row.id, ownerId: row.ownerId, projectId: row.projectId,
        name: row.name, contentType: row.contentType,
        size: row.size, createdAt: row.createdAt
      } : this.mapFile(row),
      data
    };
  }

  async deleteFile(ownerId, projectId, fileId, options = {}) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    fileId = this.validateId(fileId, "file ID");

    const row = this.metadataStore
      ? await this.metadataStore.getFileWithStoredName(ownerId, projectId, fileId)
      : this.database.prepare(`
          SELECT stored_name FROM stored_files
          WHERE id = ? AND owner_id = ? AND project_id = ?
        `).get(fileId, ownerId, projectId);

    if (!row) return { success: false };

    if (options.reservationId !== undefined && options.reservationId !== null &&
      (typeof options.reservationId !== "string" || !options.reservationId.trim())) {
      throw new TypeError("A valid reservation ID is required for quota-aware rollback.");
    }
    const storedName = row.storedName || row.stored_name;

    // Remove the metadata reference first. If remote deletion then fails,
    // the object is an unreferenced orphan rather than a broken live record.
    if (this.metadataStore) {
      const result = await this.metadataStore.deleteFile(ownerId, projectId, fileId, options);
      if (!result.success) throw new Error("File metadata changed during deletion.");
      if (result.cleanupQueued === true) return result;
      throw new Error("PostgreSQL file deletion was not durably queued.");
    } else {
      runSQLiteCommittedWrite(this.database, this.watermark, () =>
        this.database.prepare(`
          DELETE FROM stored_files
          WHERE id = ? AND owner_id = ? AND project_id = ?
        `).run(fileId, ownerId, projectId)
      );
    }

    await this.deleteStoredObject(storedName);

    return { success: true };
  }

  async deleteStoredObject(storedName) {
    if(typeof storedName!=="string"||!STORED_FILENAME_PATTERN.test(storedName))
      throw new Error("Invalid stored file name.");
    if(this.contentStore) {
      await this.contentStore.deleteObject({storedName});
      return {success:true};
    }
    const path=this.getStoredPath(storedName);
    await unlink(path).catch(error=>{if(error.code!=="ENOENT")throw error;});
    return {success:true};
  }

  checkConnection() {
    try {
      if (this.metadataStore) return this.metadataStore.checkConnection();
      this.database.prepare("SELECT 1").get();
      return {
        connected: true,
        provider: "BalaBase File Storage",
        contentStorage: this.contentStore ? "remote-object-storage" : "local-filesystem",
        version: "1.3.0"
      };
    } catch {
      return { connected: false, provider: "BalaBase File Storage" };
    }
  }

  close() {
    if (this.metadataStore) return;
    this.database.close();
  }
}
