/*
 * BALABASE FILE STORAGE ENGINE
 * Module: Independent Project File Storage
 * Version: 1.2.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 * Runtime: Node.js 22.13+
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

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
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_stored_files_project
      ON stored_files(owner_id, project_id);

      CREATE INDEX IF NOT EXISTS idx_stored_files_owner
      ON stored_files(owner_id);
    `);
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
    data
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

    await mkdir(this.storagePath, {
      recursive: true,
      mode: 0o700
    });

    let fileWritten = false;

    try {
      await writeFile(temporaryPath, data, {
        flag: "wx",
        mode: 0o600
      });

      await rename(temporaryPath, finalPath);
      fileWritten = true;

      if (this.metadataStore) {
        await this.metadataStore.insertFile({
          id, ownerId, projectId, originalName, storedName,
          contentType: this.validateContentType(contentType),
          size: data.length, createdAt: now
        });
      } else {
        this.database.prepare(`
          INSERT INTO stored_files (
            id, owner_id, project_id, original_name, stored_name,
            content_type, size, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, ownerId, projectId, originalName, storedName,
          this.validateContentType(contentType), data.length, now);
      }

      return await this.getFile(ownerId, projectId, id);

    } catch (error) {
      await unlink(temporaryPath).catch(() => {});

      if (fileWritten) {
        await unlink(finalPath).catch(() => {});
      }

      throw error;
    }
  }

  async getFile(ownerId, projectId, fileId) {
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

  async listFiles(ownerId, projectId) {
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
            size, created_at, stored_name
          FROM stored_files
          WHERE id = ? AND owner_id = ? AND project_id = ?
        `).get(fileId, ownerId, projectId);

    if (!row) {
      return null;
    }

    const path = this.getStoredPath(row.storedName || row.stored_name);
    const data = await readFile(path);

    return {
      file: this.mapFile(row),
      data
    };
  }

  async deleteFile(ownerId, projectId, fileId) {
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

    const path = this.getStoredPath(row.storedName || row.stored_name);
    await unlink(path).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });

    if (this.metadataStore) {
      const result = await this.metadataStore.deleteFile(ownerId, projectId, fileId);
      if (!result.success) throw new Error("File metadata changed during deletion.");
    } else {
      this.database.prepare(`
        DELETE FROM stored_files
        WHERE id = ? AND owner_id = ? AND project_id = ?
      `).run(fileId, ownerId, projectId);
    }

    return { success: true };
  }

  async checkConnection() {
    try {
      if (this.metadataStore) return await this.metadataStore.checkConnection();
      this.database.prepare("SELECT 1").get();
      return {
        connected: true,
        provider: "BalaBase File Storage",
        version: "1.2.0"
      };
    } catch {
      return { connected: false, provider: "BalaBase File Storage" };
    }
  }

  async close() {
    if (this.metadataStore) return;
    this.database.close();
  }
}    if (this.metadataStore) {
      const result = await this.metadataStore.deleteFile(ownerId, projectId, fileId);
      if (!result.success) {
        throw new Error("File metadata changed during deletion.");
      }
    } else {
      this.database.prepare(`
        DELETE FROM stored_files
        WHERE id = ? AND owner_id = ? AND project_id = ?
      `).run(fileId, ownerId, projectId);
    }


