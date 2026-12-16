
/*
 * BALABASE FILE STORAGE QUOTA ENGINE
 * Module: Persistent Project Storage Limits
 * Version: 1.0.1
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 * Runtime: Node.js 22.13+
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const DEFAULT_FILE_STORAGE_QUOTA = Object.freeze({
  maxBytes: 100 * 1024 * 1024,
  maxFiles: 1000
});

export class FileStorageQuotaError extends Error {
  constructor(message, code = "QUOTA_ERROR") {
    super(message);
    this.name = "FileStorageQuotaError";
    this.code = code;
  }
}

export class BalaBaseFileStorageQuota {
  constructor(options = {}) {
    this.databasePath =
      options.databasePath ||
      "./data/balabase-file-quotas.sqlite";

    this.defaultMaxBytes =
      options.defaultMaxBytes ??
      DEFAULT_FILE_STORAGE_QUOTA.maxBytes;

    this.defaultMaxFiles =
      options.defaultMaxFiles ??
      DEFAULT_FILE_STORAGE_QUOTA.maxFiles;

    this.validateLimit(
      this.defaultMaxBytes,
      "default maximum bytes"
    );

    this.validateLimit(
      this.defaultMaxFiles,
      "default maximum files"
    );

    if (
      typeof this.databasePath !== "string" ||
      !this.databasePath.trim()
    ) {
      throw new FileStorageQuotaError(
        "A valid quota database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    mkdirSync(dirname(resolve(this.databasePath)), {
      recursive: true
    });

    this.database = new DatabaseSync(this.databasePath);

    this.database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS project_file_quotas (
        owner_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        max_bytes INTEGER NOT NULL,
        max_files INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, project_id)
      );

      CREATE TABLE IF NOT EXISTS project_file_usage (
        owner_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        used_bytes INTEGER NOT NULL DEFAULT 0,
        used_files INTEGER NOT NULL DEFAULT 0,
        reserved_bytes INTEGER NOT NULL DEFAULT 0,
        reserved_files INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, project_id)
      );

      CREATE TABLE IF NOT EXISTS file_upload_reservations (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_project
      ON file_upload_reservations(owner_id, project_id);
    `);
  }

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 128
    ) {
      throw new FileStorageQuotaError(
        `Invalid ${label}.`,
        "INVALID_ID"
      );
    }

    return value.trim();
  }

  validateLimit(value, label) {
    if (
      !Number.isSafeInteger(value) ||
      value < 1
    ) {
      throw new FileStorageQuotaError(
        `Invalid ${label}.`,
        "INVALID_QUOTA_LIMIT"
      );
    }

    return value;
  }

  validateSize(value) {
    if (
      !Number.isSafeInteger(value) ||
      value < 1
    ) {
      throw new FileStorageQuotaError(
        "File size must be a positive safe integer.",
        "INVALID_FILE_SIZE"
      );
    }

    return value;
  }

  ensureUsage(ownerId, projectId) {
    this.database.prepare(`
      INSERT OR IGNORE INTO project_file_usage (
        owner_id,
        project_id,
        updated_at
      )
      VALUES (?, ?, ?)
    `).run(
      ownerId,
      projectId,
      new Date().toISOString()
    );
  }

  getQuota(ownerId, projectId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    const row = this.database.prepare(`
      SELECT max_bytes, max_files, updated_at
      FROM project_file_quotas
      WHERE owner_id = ? AND project_id = ?
    `).get(ownerId, projectId);

    return {
      ownerId,
      projectId,
      maxBytes: row?.max_bytes ?? this.defaultMaxBytes,
      maxFiles: row?.max_files ?? this.defaultMaxFiles,
      updatedAt: row?.updated_at ?? null
    };
  }

  setQuota(options, projectId, limits) {
    let ownerId;
    let maxBytes;
    let maxFiles;

    if (
      options &&
      typeof options === "object" &&
      !Array.isArray(options)
    ) {
      ({
        ownerId,
        projectId,
        maxBytes,
        maxFiles
      } = options);
    } else {
      ownerId = options;

      if (!limits || typeof limits !== "object") {
        throw new FileStorageQuotaError(
          "Quota limits are required.",
          "INVALID_QUOTA"
        );
      }

      maxBytes = limits.maxBytes;
      maxFiles = limits.maxFiles;
    }

    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    this.validateLimit(maxBytes, "maximum bytes");
    this.validateLimit(maxFiles, "maximum files");

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const usage = this.database.prepare(`
        SELECT
          used_bytes,
          used_files,
          reserved_bytes,
          reserved_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      if (
        usage.used_bytes + usage.reserved_bytes > maxBytes ||
        usage.used_files + usage.reserved_files > maxFiles
      ) {
        throw new FileStorageQuotaError(
          "New quota is below current storage usage.",
          "QUOTA_BELOW_USAGE"
        );
      }

      const now = new Date().toISOString();

      this.database.prepare(`
        INSERT INTO project_file_quotas (
          owner_id,
          project_id,
          max_bytes,
          max_files,
          updated_at
        )
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, project_id)
        DO UPDATE SET
          max_bytes = excluded.max_bytes,
          max_files = excluded.max_files,
          updated_at = excluded.updated_at
      `).run(
        ownerId,
        projectId,
        maxBytes,
        maxFiles,
        now
      );

      this.database.exec("COMMIT");

      return this.getQuota(ownerId, projectId);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  getUsage(ownerId, projectId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    this.ensureUsage(ownerId, projectId);

    const row = this.database.prepare(`
      SELECT
        used_bytes,
        used_files,
        reserved_bytes,
        reserved_files,
        updated_at
      FROM project_file_usage
      WHERE owner_id = ? AND project_id = ?
    `).get(ownerId, projectId);

    const quota = this.getQuota(ownerId, projectId);

    return {
      ownerId,
      projectId,

      usedBytes: row.used_bytes,
      usedFiles: row.used_files,
      reservedBytes: row.reserved_bytes,
      reservedFiles: row.reserved_files,

      used_bytes: row.used_bytes,
      used_files: row.used_files,
      reserved_bytes: row.reserved_bytes,
      reserved_files: row.reserved_files,

      maxBytes: quota.maxBytes,
      maxFiles: quota.maxFiles,

      availableBytes: Math.max(
        0,
        quota.maxBytes -
          row.used_bytes -
          row.reserved_bytes
      ),

      availableFiles: Math.max(
        0,
        quota.maxFiles -
          row.used_files -
          row.reserved_files
      ),

      updatedAt: row.updated_at
    };
  }

  reserveUpload(options, projectId, size) {
    let ownerId;

    if (
      options &&
      typeof options === "object" &&
      !Array.isArray(options)
    ) {
      ({ ownerId, projectId, size } = options);
    } else {
      ownerId = options;
    }

    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    size = this.validateSize(size);

    const reservationId = randomUUID();
    const now = new Date().toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const usage = this.database.prepare(`
        SELECT
          used_bytes,
          used_files,
          reserved_bytes,
          reserved_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      const quota = this.getQuota(ownerId, projectId);

      if (
        usage.used_bytes +
        usage.reserved_bytes +
        size > quota.maxBytes
      ) {
        throw new FileStorageQuotaError(
          "Project storage byte quota exceeded.",
          "STORAGE_QUOTA_EXCEEDED"
        );
      }

      if (
        usage.used_files +
        usage.reserved_files +
        1 > quota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Project file count quota exceeded.",
          "FILE_COUNT_QUOTA_EXCEEDED"
        );
      }

      this.database.prepare(`
        INSERT INTO file_upload_reservations (
          id,
          owner_id,
          project_id,
          size,
          created_at
        )
        VALUES (?, ?, ?, ?, ?)
      `).run(
        reservationId,
        ownerId,
        projectId,
        size,
        now
      );

      this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes + ?,
          reserved_files = reserved_files + 1,
          updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(
        size,
        now,
        ownerId,
        projectId
      );

      this.database.exec("COMMIT");

      return {
        id: reservationId,
        reservationId,
        ownerId,
        projectId,
        size,
        success: true
      };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  commitUpload(reservationId) {
    reservationId = this.validateId(
      reservationId,
      "reservation ID"
    );

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const reservation = this.database.prepare(`
        SELECT *
        FROM file_upload_reservations
        WHERE id = ?
      `).get(reservationId);

      if (!reservation) {
        throw new FileStorageQuotaError(
          "Upload reservation does not exist.",
          "RESERVATION_NOT_FOUND"
        );
      }

      const now = new Date().toISOString();

      const result = this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes - ?,
          reserved_files = reserved_files - 1,
          used_bytes = used_bytes + ?,
          used_files = used_files + 1,
          updated_at = ?
        WHERE
          owner_id = ?
          AND project_id = ?
          AND reserved_bytes >= ?
          AND reserved_files >= 1
      `).run(
        reservation.size,
        reservation.size,
        now,
        reservation.owner_id,
        reservation.project_id,
        reservation.size
      );

      if (result.changes !== 1) {
        throw new FileStorageQuotaError(
          "Reservation usage could not be committed.",
          "INVALID_RESERVATION_USAGE"
        );
      }

      this.database.prepare(`
        DELETE FROM file_upload_reservations
        WHERE id = ?
      `).run(reservationId);

      this.database.exec("COMMIT");

      return {
        success: true,
        ownerId: reservation.owner_id,
        projectId: reservation.project_id,
        size: reservation.size
      };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  cancelUpload(reservationId) {
    reservationId = this.validateId(
      reservationId,
      "reservation ID"
    );

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const reservation = this.database.prepare(`
        SELECT *
        FROM file_upload_reservations
        WHERE id = ?
      `).get(reservationId);

      if (!reservation) {
        throw new FileStorageQuotaError(
          "Upload reservation does not exist.",
          "RESERVATION_NOT_FOUND"
        );
      }

      const result = this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes - ?,
          reserved_files = reserved_files - 1,
          updated_at = ?
        WHERE
          owner_id = ?
          AND project_id = ?
          AND reserved_bytes >= ?
          AND reserved_files >= 1
      `).run(
        reservation.size,
        new Date().toISOString(),
        reservation.owner_id,
        reservation.project_id,
        reservation.size
      );

      if (result.changes !== 1) {
        throw new FileStorageQuotaError(
          "Reservation usage could not be cancelled.",
          "INVALID_RESERVATION_USAGE"
        );
      }

      this.database.prepare(`
        DELETE FROM file_upload_reservations
        WHERE id = ?
      `).run(reservationId);

      this.database.exec("COMMIT");

      return { success: true };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  releaseStorage(options, projectId, size) {
    let ownerId;

    if (
      options &&
      typeof options === "object" &&
      !Array.isArray(options)
    ) {
      ({ ownerId, projectId, size } = options);
    } else {
      ownerId = options;
    }

    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    size = this.validateSize(size);

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const usage = this.database.prepare(`
        SELECT used_bytes, used_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      if (
        usage.used_bytes < size ||
        usage.used_files < 1
      ) {
        throw new FileStorageQuotaError(
          "Storage usage cannot be reduced below zero.",
          "INVALID_USAGE_RELEASE"
        );
      }

      this.database.prepare(`
        UPDATE project_file_usage
        SET
          used_bytes = used_bytes - ?,
          used_files = used_files - 1,
          updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(
        size,
        new Date().toISOString(),
        ownerId,
        projectId
      );

      this.database.exec("COMMIT");

      return {
        success: true,
        releasedBytes: size
      };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  checkConnection() {
    try {
      this.database.prepare("SELECT 1").get();
      return true;
    } catch {
      return false;
    }
  }

  close() {
    if (this.database) {
      this.database.close();
      this.database = null;
    }
  }
}
