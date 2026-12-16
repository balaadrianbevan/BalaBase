/*
 * BALABASE FILE STORAGE QUOTA ENGINE
 * Module: Persistent Project and Owner Storage Limits
 * Version: 1.1.0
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

export const DEFAULT_OWNER_FILE_STORAGE_QUOTA = Object.freeze({
  maxBytes: 1024 * 1024 * 1024,
  maxFiles: 10000
});

export const DEFAULT_RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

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

    this.defaultOwnerMaxBytes =
      options.defaultOwnerMaxBytes ??
      DEFAULT_OWNER_FILE_STORAGE_QUOTA.maxBytes;

    this.defaultOwnerMaxFiles =
      options.defaultOwnerMaxFiles ??
      DEFAULT_OWNER_FILE_STORAGE_QUOTA.maxFiles;

    this.reservationTtlMs =
      options.reservationTtlMs ??
      DEFAULT_RESERVATION_TTL_MS;

    this.validateLimit(this.defaultMaxBytes, "default maximum bytes");
    this.validateLimit(this.defaultMaxFiles, "default maximum files");
    this.validateLimit(this.defaultOwnerMaxBytes, "default owner maximum bytes");
    this.validateLimit(this.defaultOwnerMaxFiles, "default owner maximum files");

    if (
      typeof this.databasePath !== "string" ||
      !this.databasePath.trim()
    ) {
      throw new FileStorageQuotaError(
        "A valid quota database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    if (
      !Number.isSafeInteger(this.reservationTtlMs) ||
      this.reservationTtlMs < 1000
    ) {
      throw new FileStorageQuotaError(
        "Reservation expiry must be at least 1000 milliseconds.",
        "INVALID_RESERVATION_TTL"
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

      CREATE TABLE IF NOT EXISTS owner_file_quotas (
        owner_id TEXT PRIMARY KEY,
        max_bytes INTEGER NOT NULL,
        max_files INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS owner_file_usage (
        owner_id TEXT PRIMARY KEY,
        used_bytes INTEGER NOT NULL DEFAULT 0,
        used_files INTEGER NOT NULL DEFAULT 0,
        reserved_bytes INTEGER NOT NULL DEFAULT 0,
        reserved_files INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_upload_reservations (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_project
      ON file_upload_reservations(owner_id, project_id);

      CREATE INDEX IF NOT EXISTS idx_file_quota_reservations_expiry
      ON file_upload_reservations(expires_at);
    `);

    this.migrateReservationSchema();
  }

  migrateReservationSchema() {
    const columns = this.database.prepare(
      "PRAGMA table_info(file_upload_reservations)"
    ).all();

    if (!columns.some(column => column.name === "expires_at")) {
      this.database.exec(`
        ALTER TABLE file_upload_reservations
        ADD COLUMN expires_at TEXT
      `);
    }

    /*
     * Existing reservations receive a fresh expiry window
     * during migration instead of being discarded.
     */
    this.database.prepare(`
      UPDATE file_upload_reservations
      SET expires_at = ?
      WHERE expires_at IS NULL
    `).run(
      new Date(Date.now() + this.reservationTtlMs).toISOString()
    );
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
    const now = new Date().toISOString();

    this.database.prepare(`
      INSERT OR IGNORE INTO project_file_usage (
        owner_id,
        project_id,
        updated_at
      )
      VALUES (?, ?, ?)
    `).run(ownerId, projectId, now);

    this.database.prepare(`
      INSERT OR IGNORE INTO owner_file_usage (
        owner_id,
        updated_at
      )
      VALUES (?, ?)
    `).run(ownerId, now);
  }

  getProjectQuotaRow(ownerId, projectId) {
    return this.database.prepare(`
      SELECT max_bytes, max_files, updated_at
      FROM project_file_quotas
      WHERE owner_id = ? AND project_id = ?
    `).get(ownerId, projectId);
  }

  getOwnerQuotaRow(ownerId) {
    return this.database.prepare(`
      SELECT max_bytes, max_files, updated_at
      FROM owner_file_quotas
      WHERE owner_id = ?
    `).get(ownerId);
  }

  getQuota(ownerId, projectId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    const row = this.getProjectQuotaRow(ownerId, projectId);

    return {
      ownerId,
      projectId,
      maxBytes: row?.max_bytes ?? this.defaultMaxBytes,
      maxFiles: row?.max_files ?? this.defaultMaxFiles,
      updatedAt: row?.updated_at ?? null
    };
  }

  getOwnerQuota(ownerId) {
    ownerId = this.validateId(ownerId, "owner ID");

    const row = this.getOwnerQuotaRow(ownerId);

    return {
      ownerId,
      maxBytes: row?.max_bytes ?? this.defaultOwnerMaxBytes,
      maxFiles: row?.max_files ?? this.defaultOwnerMaxFiles,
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
        SELECT used_bytes, used_files, reserved_bytes, reserved_files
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
          owner_id, project_id, max_bytes, max_files, updated_at
        )
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, project_id)
        DO UPDATE SET
          max_bytes = excluded.max_bytes,
          max_files = excluded.max_files,
          updated_at = excluded.updated_at
      `).run(ownerId, projectId, maxBytes, maxFiles, now);

      this.database.exec("COMMIT");

      return this.getQuota(ownerId, projectId);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  setOwnerQuota(options) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new FileStorageQuotaError(
        "Owner quota options are required.",
        "INVALID_QUOTA"
      );
    }

    const ownerId = this.validateId(options.ownerId, "owner ID");
    const maxBytes = this.validateLimit(
      options.maxBytes,
      "owner maximum bytes"
    );
    const maxFiles = this.validateLimit(
      options.maxFiles,
      "owner maximum files"
    );

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const now = new Date().toISOString();

      this.database.prepare(`
        INSERT OR IGNORE INTO owner_file_usage (
          owner_id, updated_at
        )
        VALUES (?, ?)
      `).run(ownerId, now);

      const usage = this.database.prepare(`
        SELECT used_bytes, used_files, reserved_bytes, reserved_files
        FROM owner_file_usage
        WHERE owner_id = ?
      `).get(ownerId);

      if (
        usage.used_bytes + usage.reserved_bytes > maxBytes ||
        usage.used_files + usage.reserved_files > maxFiles
      ) {
        throw new FileStorageQuotaError(
          "New owner quota is below current storage usage.",
          "QUOTA_BELOW_USAGE"
        );
      }

      this.database.prepare(`
        INSERT INTO owner_file_quotas (
          owner_id, max_bytes, max_files, updated_at
        )
        VALUES (?, ?, ?, ?)
        ON CONFLICT(owner_id)
        DO UPDATE SET
          max_bytes = excluded.max_bytes,
          max_files = excluded.max_files,
          updated_at = excluded.updated_at
      `).run(ownerId, maxBytes, maxFiles, now);

      this.database.exec("COMMIT");

      return this.getOwnerQuota(ownerId);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  cleanupExpiredReservations() {
    const now = new Date().toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const expired = this.database.prepare(`
        SELECT id, owner_id, project_id, size
        FROM file_upload_reservations
        WHERE expires_at IS NOT NULL
          AND expires_at <= ?
      `).all(now);

      for (const reservation of expired) {
        const projectResult = this.database.prepare(`
          UPDATE project_file_usage
          SET
            reserved_bytes = reserved_bytes - ?,
            reserved_files = reserved_files - 1,
            updated_at = ?
          WHERE owner_id = ?
            AND project_id = ?
            AND reserved_bytes >= ?
            AND reserved_files >= 1
        `).run(
          reservation.size,
          now,
          reservation.owner_id,
          reservation.project_id,
          reservation.size
        );

        const ownerResult = this.database.prepare(`
          UPDATE owner_file_usage
          SET
            reserved_bytes = reserved_bytes - ?,
            reserved_files = reserved_files - 1,
            updated_at = ?
          WHERE owner_id = ?
            AND reserved_bytes >= ?
            AND reserved_files >= 1
        `).run(
          reservation.size,
          now,
          reservation.owner_id,
          reservation.size
        );

        if (
          projectResult.changes !== 1 ||
          ownerResult.changes !== 1
        ) {
          throw new FileStorageQuotaError(
            "Expired reservation accounting is inconsistent.",
            "INVALID_RESERVATION_USAGE"
          );
        }

        this.database.prepare(`
          DELETE FROM file_upload_reservations
          WHERE id = ?
        `).run(reservation.id);
      }

      this.database.exec("COMMIT");

      return {
        success: true,
        expiredReservations: expired.length
      };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  getUsage(ownerId, projectId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    this.cleanupExpiredReservations();
    this.ensureUsage(ownerId, projectId);

    const row = this.database.prepare(`
      SELECT
        used_bytes, used_files,
        reserved_bytes, reserved_files,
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
        quota.maxBytes - row.used_bytes - row.reserved_bytes
      ),
      availableFiles: Math.max(
        0,
        quota.maxFiles - row.used_files - row.reserved_files
      ),
      updatedAt: row.updated_at
    };
  }

  getOwnerUsage(ownerId) {
    ownerId = this.validateId(ownerId, "owner ID");

    this.cleanupExpiredReservations();

    const now = new Date().toISOString();

    this.database.prepare(`
      INSERT OR IGNORE INTO owner_file_usage (
        owner_id, updated_at
      )
      VALUES (?, ?)
    `).run(ownerId, now);

    const row = this.database.prepare(`
      SELECT
        used_bytes, used_files,
        reserved_bytes, reserved_files,
        updated_at
      FROM owner_file_usage
      WHERE owner_id = ?
    `).get(ownerId);

    const quota = this.getOwnerQuota(ownerId);

    return {
      ownerId,
      usedBytes: row.used_bytes,
      usedFiles: row.used_files,
      reservedBytes: row.reserved_bytes,
      reservedFiles: row.reserved_files,
      maxBytes: quota.maxBytes,
      maxFiles: quota.maxFiles,
      availableBytes: Math.max(
        0,
        quota.maxBytes - row.used_bytes - row.reserved_bytes
      ),
      availableFiles: Math.max(
        0,
        quota.maxFiles - row.used_files - row.reserved_files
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

    this.cleanupExpiredReservations();

    const reservationId = randomUUID();
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const expiresAt = new Date(
      nowDate.getTime() + this.reservationTtlMs
    ).toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const projectUsage = this.database.prepare(`
        SELECT used_bytes, used_files, reserved_bytes, reserved_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      const ownerUsage = this.database.prepare(`
        SELECT used_bytes, used_files, reserved_bytes, reserved_files
        FROM owner_file_usage
        WHERE owner_id = ?
      `).get(ownerId);

      const projectQuota = this.getQuota(ownerId, projectId);
      const ownerQuota = this.getOwnerQuota(ownerId);

      if (
        projectUsage.used_bytes +
        projectUsage.reserved_bytes +
        size > projectQuota.maxBytes
      ) {
        throw new FileStorageQuotaError(
          "Project storage byte quota exceeded.",
          "STORAGE_QUOTA_EXCEEDED"
        );
      }

      if (
        projectUsage.used_files +
        projectUsage.reserved_files +
        1 > projectQuota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Project file count quota exceeded.",
          "FILE_COUNT_QUOTA_EXCEEDED"
        );
      }

      if (
        ownerUsage.used_bytes +
        ownerUsage.reserved_bytes +
        size > ownerQuota.maxBytes
      ) {
        throw new FileStorageQuotaError(
          "Owner storage byte quota exceeded.",
          "OWNER_STORAGE_QUOTA_EXCEEDED"
        );
      }

      if (
        ownerUsage.used_files +
        ownerUsage.reserved_files +
        1 > ownerQuota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Owner file count quota exceeded.",
          "OWNER_FILE_COUNT_QUOTA_EXCEEDED"
        );
      }

      this.database.prepare(`
        INSERT INTO file_upload_reservations (
          id, owner_id, project_id, size, created_at, expires_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        reservationId,
        ownerId,
        projectId,
        size,
        now,
        expiresAt
      );

      this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes + ?,
          reserved_files = reserved_files + 1,
          updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(size, now, ownerId, projectId);

      this.database.prepare(`
        UPDATE owner_file_usage
        SET
          reserved_bytes = reserved_bytes + ?,
          reserved_files = reserved_files + 1,
          updated_at = ?
        WHERE owner_id = ?
      `).run(size, now, ownerId);

      this.database.exec("COMMIT");

      return {
        id: reservationId,
        reservationId,
        ownerId,
        projectId,
        size,
        expiresAt,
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

    this.cleanupExpiredReservations();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const reservation = this.database.prepare(`
        SELECT *
        FROM file_upload_reservations
        WHERE id = ?
      `).get(reservationId);

      if (!reservation) {
        throw new FileStorageQuotaError(
          "Upload reservation does not exist or has expired.",
          "RESERVATION_NOT_FOUND"
        );
      }

      const now = new Date().toISOString();

      const projectResult = this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes - ?,
          reserved_files = reserved_files - 1,
          used_bytes = used_bytes + ?,
          used_files = used_files + 1,
          updated_at = ?
        WHERE owner_id = ?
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

      const ownerResult = this.database.prepare(`
        UPDATE owner_file_usage
        SET
          reserved_bytes = reserved_bytes - ?,
          reserved_files = reserved_files - 1,
          used_bytes = used_bytes + ?,
          used_files = used_files + 1,
          updated_at = ?
        WHERE owner_id = ?
          AND reserved_bytes >= ?
          AND reserved_files >= 1
      `).run(
        reservation.size,
        reservation.size,
        now,
        reservation.owner_id,
        reservation.size
      );

      if (
        projectResult.changes !== 1 ||
        ownerResult.changes !== 1
      ) {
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

      const now = new Date().toISOString();

      const projectResult = this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes - ?,
          reserved_files = reserved_files - 1,
          updated_at = ?
        WHERE owner_id = ?
          AND project_id = ?
          AND reserved_bytes >= ?
          AND reserved_files >= 1
      `).run(
        reservation.size,
        now,
        reservation.owner_id,
        reservation.project_id,
        reservation.size
      );

      const ownerResult = this.database.prepare(`
        UPDATE owner_file_usage
        SET
          reserved_bytes = reserved_bytes - ?,
          reserved_files = reserved_files - 1,
          updated_at = ?
        WHERE owner_id = ?
          AND reserved_bytes >= ?
          AND reserved_files >= 1
      `).run(
        reservation.size,
        now,
        reservation.owner_id,
        reservation.size
      );

      if (
        projectResult.changes !== 1 ||
        ownerResult.changes !== 1
      ) {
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

      const projectResult = this.database.prepare(`
        UPDATE project_file_usage
        SET
          used_bytes = used_bytes - ?,
          used_files = used_files - 1,
          updated_at = ?
        WHERE owner_id = ?
          AND project_id = ?
          AND used_bytes >= ?
          AND used_files >= 1
      `).run(
        size,
        new Date().toISOString(),
        ownerId,
        projectId,
        size
      );

      const ownerResult = this.database.prepare(`
        UPDATE owner_file_usage
        SET
          used_bytes = used_bytes - ?,
          used_files = used_files - 1,
          updated_at = ?
        WHERE owner_id = ?
          AND used_bytes >= ?
          AND used_files >= 1
      `).run(
        size,
        new Date().toISOString(),
        ownerId,
        size
      );

      if (
        projectResult.changes !== 1 ||
        ownerResult.changes !== 1
      ) {
        throw new FileStorageQuotaError(
          "Storage usage cannot be reduced below zero.",
          "INVALID_USAGE_RELEASE"
        );
      }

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

  reconcileProjectUsage(options) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new FileStorageQuotaError(
        "Reconciliation options are required.",
        "INVALID_RECONCILIATION"
      );
    }

    const ownerId = this.validateId(options.ownerId, "owner ID");
    const projectId = this.validateId(options.projectId, "project ID");
    const usedBytes = options.usedBytes;
    const usedFiles = options.usedFiles;

    if (!Number.isSafeInteger(usedBytes) || usedBytes < 0) {
      throw new FileStorageQuotaError(
        "Reconciled bytes must be a non-negative safe integer.",
        "INVALID_RECONCILIATION"
      );
    }

    if (!Number.isSafeInteger(usedFiles) || usedFiles < 0) {
      throw new FileStorageQuotaError(
        "Reconciled file count must be a non-negative safe integer.",
        "INVALID_RECONCILIATION"
      );
    }

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const current = this.database.prepare(`
        SELECT used_bytes, used_files, reserved_bytes, reserved_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      const byteDifference = usedBytes - current.used_bytes;
      const fileDifference = usedFiles - current.used_files;

      const ownerUpdate = this.database.prepare(`
        UPDATE owner_file_usage
        SET
          used_bytes = used_bytes + ?,
          used_files = used_files + ?,
          updated_at = ?
        WHERE owner_id = ?
          AND used_bytes + ? >= 0
          AND used_files + ? >= 0
      `).run(
        byteDifference,
        fileDifference,
        new Date().toISOString(),
        ownerId,
        byteDifference,
        fileDifference
      );

      if (ownerUpdate.changes !== 1) {
        throw new FileStorageQuotaError(
          "Owner usage reconciliation would produce invalid totals.",
          "INVALID_RECONCILIATION"
        );
      }

      this.database.prepare(`
        UPDATE project_file_usage
        SET
          used_bytes = ?,
          used_files = ?,
          updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(
        usedBytes,
        usedFiles,
        new Date().toISOString(),
        ownerId,
        projectId
      );

      this.database.exec("COMMIT");

      return this.getUsage(ownerId, projectId);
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
