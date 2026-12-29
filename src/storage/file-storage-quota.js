
/*
 * BALABASE FILE STORAGE QUOTA ENGINE
 * Module: Project and Owner-Wide Storage Limits
 * Version: 1.1.1
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 * Runtime: Node.js 22.13+
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";

export const DEFAULT_FILE_STORAGE_QUOTA = Object.freeze({
  maxBytes: 100 * 1024 * 1024,
  maxFiles: 1000
});

export const DEFAULT_OWNER_FILE_STORAGE_QUOTA = Object.freeze({
  maxBytes: 1024 * 1024 * 1024,
  maxFiles: 10000
});

export const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000;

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
      options.databasePath || "./data/balabase-file-quotas.sqlite";
    this.ownsDatabase = !options.database;
    this.legacyDatabasePath = options.legacyDatabasePath ?? null;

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

    this.reservationTTLms =
      options.reservationTTLms ??
      DEFAULT_RESERVATION_TTL_MS;

    this.validateLimit(this.defaultMaxBytes, "default maximum bytes");
    this.validateLimit(this.defaultMaxFiles, "default maximum files");
    this.validateLimit(this.defaultOwnerMaxBytes, "default owner maximum bytes");
    this.validateLimit(this.defaultOwnerMaxFiles, "default owner maximum files");
    this.validateLimit(this.reservationTTLms, "reservation lifetime");

    if (!options.database && (
      typeof this.databasePath !== "string" ||
      !this.databasePath.trim()
    )) {
      throw new FileStorageQuotaError(
        "A valid quota database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    if (options.database) {
      if (typeof options.database.exec !== "function" ||
          typeof options.database.prepare !== "function") {
        throw new FileStorageQuotaError("A compatible shared SQLite database is required.", "INVALID_DATABASE");
      }
      this.database = options.database;
    } else {
      mkdirSync(dirname(resolve(this.databasePath)), { recursive: true });
      this.database = new DatabaseSync(this.databasePath);
    }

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

      CREATE TABLE IF NOT EXISTS file_storage_operations (
        operation_id TEXT PRIMARY KEY,
        operation_type TEXT NOT NULL CHECK (operation_type IN ('upload', 'delete')),
        file_id TEXT NOT NULL,
        stored_name TEXT NOT NULL,
        size INTEGER NOT NULL CHECK (size > 0),
        content_sha256 TEXT,
        status TEXT NOT NULL CHECK (status IN ('committed', 'pending_delete', 'deleted')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_object_cleanup_outbox (
        id TEXT PRIMARY KEY,
        operation_id TEXT NOT NULL UNIQUE,
        stored_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'processing', 'completed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        available_at TEXT NOT NULL,
        lease_until TEXT,
        lease_token TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_file_object_cleanup_ready
      ON file_object_cleanup_outbox(status, available_at, lease_until);
    `);

    this.watermark = new SQLiteCommittedWriteWatermark(this.database);
    this.migrateReservationExpiry();
    this.migrateLegacyQuotaDatabase(this.legacyDatabasePath);
  }

  recordCommittedWrite() {
    return this.watermark.recordCommittedWrite({
      transactionId: randomUUID()
    });
  }

  migrateLegacyQuotaDatabase(legacyPath) {
    if (typeof legacyPath !== "string" || !legacyPath.trim() ||
        !existsSync(legacyPath) || resolve(legacyPath) === resolve(this.databasePath)) {
      return { migrated: false, rows: 0 };
    }

    const legacy = new DatabaseSync(resolve(legacyPath), { readOnly: true });
    let migratedRows = 0;
    try {
      const hasTable = name => Boolean(legacy.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
      ).get(name));
      const readRows = name => hasTable(name)
        ? legacy.prepare("SELECT * FROM " + name).all()
        : [];
      const quotaRows = readRows("project_file_quotas");
      const usageRows = readRows("project_file_usage");
      const ownerRows = readRows("owner_file_quotas");
      const reservationRows = readRows("file_upload_reservations");

      this.database.exec("BEGIN IMMEDIATE");
      try {
        const insertQuota = this.database.prepare(`
          INSERT OR IGNORE INTO project_file_quotas
          (owner_id, project_id, max_bytes, max_files, updated_at)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const row of quotaRows) {
          migratedRows += Number(insertQuota.run(
            row.owner_id, row.project_id, row.max_bytes, row.max_files, row.updated_at
          ).changes);
        }

        const insertUsage = this.database.prepare(`
          INSERT OR IGNORE INTO project_file_usage
          (owner_id, project_id, used_bytes, used_files, reserved_bytes, reserved_files, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const row of usageRows) {
          migratedRows += Number(insertUsage.run(
            row.owner_id, row.project_id, row.used_bytes, row.used_files,
            row.reserved_bytes, row.reserved_files, row.updated_at
          ).changes);
        }

        const insertOwner = this.database.prepare(`
          INSERT OR IGNORE INTO owner_file_quotas
          (owner_id, max_bytes, max_files, updated_at)
          VALUES (?, ?, ?, ?)
        `);
        for (const row of ownerRows) {
          migratedRows += Number(insertOwner.run(
            row.owner_id, row.max_bytes, row.max_files, row.updated_at
          ).changes);
        }

        const insertReservation = this.database.prepare(`
          INSERT OR IGNORE INTO file_upload_reservations
          (id, owner_id, project_id, size, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const row of reservationRows) {
          migratedRows += Number(insertReservation.run(
            row.id, row.owner_id, row.project_id, row.size,
            row.created_at, row.expires_at ?? null
          ).changes);
        }

        if (migratedRows > 0) this.recordCommittedWrite();
        this.database.exec("COMMIT");
      } catch (error) {
        this.database.exec("ROLLBACK");
        throw error;
      }
    } finally {
      legacy.close();
    }

    return { migrated: migratedRows > 0, rows: migratedRows };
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
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new FileStorageQuotaError(
        `Invalid ${label}.`,
        "INVALID_QUOTA_LIMIT"
      );
    }

    return value;
  }

  validateSize(value) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new FileStorageQuotaError(
        "File size must be a positive safe integer.",
        "INVALID_FILE_SIZE"
      );
    }

    return value;
  }

  migrateReservationExpiry() {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const columns = this.database.prepare(
        "PRAGMA table_info(file_upload_reservations)"
      ).all();

      let changed = false;
      if (!columns.some(column => column.name === "expires_at")) {
        this.database.exec(
          "ALTER TABLE file_upload_reservations ADD COLUMN expires_at TEXT"
        );
        changed = true;
      }

      const expiry = new Date(
        Date.now() + this.reservationTTLms
      ).toISOString();

      const result = this.database.prepare(`
        UPDATE file_upload_reservations
        SET expires_at = ?
        WHERE expires_at IS NULL
      `).run(expiry);

      changed = changed || Number(result.changes) > 0;
      if (changed) this.recordCommittedWrite();
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  ensureUsage(ownerId, projectId) {
    this.database.prepare(`
      INSERT OR IGNORE INTO project_file_usage (
        owner_id,
        project_id,
        updated_at
      )
      VALUES (?, ?, ?)
    `).run(ownerId, projectId, new Date().toISOString());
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

    if (options && typeof options === "object" && !Array.isArray(options)) {
      ({ ownerId, projectId, maxBytes, maxFiles } = options);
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

      this.recordCommittedWrite();
      this.database.exec("COMMIT");
      return this.getQuota(ownerId, projectId);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  getOwnerQuota(ownerId) {
    ownerId = this.validateId(ownerId, "owner ID");

    const row = this.database.prepare(`
      SELECT max_bytes, max_files, updated_at
      FROM owner_file_quotas
      WHERE owner_id = ?
    `).get(ownerId);

    return {
      ownerId,
      maxBytes: row?.max_bytes ?? this.defaultOwnerMaxBytes,
      maxFiles: row?.max_files ?? this.defaultOwnerMaxFiles,
      updatedAt: row?.updated_at ?? null
    };
  }

  getOwnerUsage(ownerId) {
    ownerId = this.validateId(ownerId, "owner ID");

    const row = this.database.prepare(`
      SELECT
        COALESCE(SUM(used_bytes), 0) AS used_bytes,
        COALESCE(SUM(used_files), 0) AS used_files,
        COALESCE(SUM(reserved_bytes), 0) AS reserved_bytes,
        COALESCE(SUM(reserved_files), 0) AS reserved_files
      FROM project_file_usage
      WHERE owner_id = ?
    `).get(ownerId);

    const quota = this.getOwnerQuota(ownerId);

    return {
      ownerId,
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
      )
    };
  }

  setOwnerQuota(options, limits) {
    let ownerId;
    let maxBytes;
    let maxFiles;

    if (options && typeof options === "object" && !Array.isArray(options)) {
      ({ ownerId, maxBytes, maxFiles } = options);
    } else {
      ownerId = options;
      maxBytes = limits?.maxBytes;
      maxFiles = limits?.maxFiles;
    }

    ownerId = this.validateId(ownerId, "owner ID");
    this.validateLimit(maxBytes, "owner maximum bytes");
    this.validateLimit(maxFiles, "owner maximum files");

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const usage = this.getOwnerUsage(ownerId);

      if (
        usage.usedBytes + usage.reservedBytes > maxBytes ||
        usage.usedFiles + usage.reservedFiles > maxFiles
      ) {
        throw new FileStorageQuotaError(
          "New owner quota is below current storage usage.",
          "QUOTA_BELOW_USAGE"
        );
      }

      const now = new Date().toISOString();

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

      this.recordCommittedWrite();
      this.database.exec("COMMIT");
      return this.getOwnerQuota(ownerId);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  getUsage(ownerId, projectId) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");

    const row = this.database.prepare(`
      SELECT
        used_bytes, used_files, reserved_bytes, reserved_files, updated_at
      FROM project_file_usage
      WHERE owner_id = ? AND project_id = ?
    `).get(ownerId, projectId);

    const usage = row ?? {
      used_bytes: 0,
      used_files: 0,
      reserved_bytes: 0,
      reserved_files: 0,
      updated_at: null
    };
    const quota = this.getQuota(ownerId, projectId);

    return {
      ownerId,
      projectId,
      usedBytes: usage.used_bytes,
      usedFiles: usage.used_files,
      reservedBytes: usage.reserved_bytes,
      reservedFiles: usage.reserved_files,
      used_bytes: usage.used_bytes,
      used_files: usage.used_files,
      reserved_bytes: usage.reserved_bytes,
      reserved_files: usage.reserved_files,
      maxBytes: quota.maxBytes,
      maxFiles: quota.maxFiles,
      availableBytes: Math.max(
        0,
        quota.maxBytes - usage.used_bytes - usage.reserved_bytes
      ),
      availableFiles: Math.max(
        0,
        quota.maxFiles - usage.used_files - usage.reserved_files
      ),
      updatedAt: usage.updated_at
    };
  }

  reserveUpload(options, projectId, size) {
    let ownerId;

    if (options && typeof options === "object" && !Array.isArray(options)) {
      ({ ownerId, projectId, size } = options);
    } else {
      ownerId = options;
    }

    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    size = this.validateSize(size);

    const reservationId = randomUUID();
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(
      now.getTime() + this.reservationTTLms
    ).toISOString();

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const usage = this.database.prepare(`
        SELECT used_bytes, used_files, reserved_bytes, reserved_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      const quota = this.getQuota(ownerId, projectId);

      if (
        usage.used_bytes + usage.reserved_bytes + size >
        quota.maxBytes
      ) {
        throw new FileStorageQuotaError(
          "Project storage byte quota exceeded.",
          "STORAGE_QUOTA_EXCEEDED"
        );
      }

      if (
        usage.used_files + usage.reserved_files + 1 >
        quota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Project file count quota exceeded.",
          "FILE_COUNT_QUOTA_EXCEEDED"
        );
      }

      const ownerUsage = this.getOwnerUsage(ownerId);
      const ownerQuota = this.getOwnerQuota(ownerId);

      if (
        ownerUsage.usedBytes + ownerUsage.reservedBytes + size >
        ownerQuota.maxBytes
      ) {
        throw new FileStorageQuotaError(
          "Owner-wide storage quota exceeded.",
          "OWNER_STORAGE_QUOTA_EXCEEDED"
        );
      }

      if (
        ownerUsage.usedFiles + ownerUsage.reservedFiles + 1 >
        ownerQuota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Owner-wide file count quota exceeded.",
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
        createdAt,
        expiresAt
      );

      this.database.prepare(`
        UPDATE project_file_usage
        SET
          reserved_bytes = reserved_bytes + ?,
          reserved_files = reserved_files + 1,
          updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(size, createdAt, ownerId, projectId);

      this.recordCommittedWrite();
      this.database.exec("COMMIT");

      return {
        id: reservationId,
        reservationId,
        ownerId,
        projectId,
        size,
        createdAt,
        expiresAt,
        success: true
      };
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
        WHERE expires_at IS NOT NULL AND expires_at <= ?
      `).all(now);

      for (const reservation of expired) {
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
          now,
          reservation.owner_id,
          reservation.project_id,
          reservation.size
        );

        if (result.changes !== 1) {
          throw new FileStorageQuotaError(
            "Expired reservation usage is inconsistent.",
            "INVALID_RESERVATION_USAGE"
          );
        }

        this.database.prepare(`
          DELETE FROM file_upload_reservations
          WHERE id = ?
        `).run(reservation.id);
      }

      if (expired.length > 0) this.recordCommittedWrite();
      this.database.exec("COMMIT");

      return {
        success: true,
        expiredReservations: expired.length,
        cleanedReservations: expired.length
      };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  commitUpload(reservationId, options = {}) {
    reservationId = this.validateId(reservationId, "reservation ID");
    const fileMetadata = options?.fileMetadata ?? null;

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

      if (fileMetadata !== null) {
        const storedName = fileMetadata.storedName;
        const contentSha256 = fileMetadata.contentSha256;
        if (fileMetadata.pendingMetadataCommit !== true ||
            typeof fileMetadata.id !== "string" ||
            typeof fileMetadata.ownerId !== "string" ||
            typeof fileMetadata.projectId !== "string" ||
            fileMetadata.ownerId !== reservation.owner_id ||
            fileMetadata.projectId !== reservation.project_id ||
            fileMetadata.size !== Number(reservation.size) ||
            typeof storedName !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i.test(storedName) ||
            typeof contentSha256 !== "string" ||
            !/^[a-f0-9]{64}$/i.test(contentSha256)) {
          throw new FileStorageQuotaError("Staged file metadata does not match its reservation.", "INVALID_STAGED_FILE");
        }
        this.database.prepare(`
          INSERT INTO stored_files (
            id, owner_id, project_id, original_name, stored_name,
            content_type, size, created_at, content_sha256
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          fileMetadata.id, fileMetadata.ownerId, fileMetadata.projectId,
          fileMetadata.name, storedName, fileMetadata.contentType,
          fileMetadata.size, fileMetadata.createdAt, contentSha256
        );
        this.database.prepare(`
          INSERT INTO file_storage_operations (
            operation_id, operation_type, file_id, stored_name,
            size, content_sha256, status, created_at, updated_at
          ) VALUES (?, 'upload', ?, ?, ?, ?, 'committed', ?, ?)
        `).run(
          reservationId, fileMetadata.id, storedName,
          fileMetadata.size, contentSha256, now, now
        );
      }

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
        DELETE FROM file_upload_reservations WHERE id = ?
      `).run(reservationId);

      this.recordCommittedWrite();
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
    reservationId = this.validateId(reservationId, "reservation ID");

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
        DELETE FROM file_upload_reservations WHERE id = ?
      `).run(reservationId);

      this.recordCommittedWrite();
      this.database.exec("COMMIT");
      return { success: true };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  queueOrphanCleanup({ fileId, storedName, size, contentSha256 = null } = {}) {
    fileId = this.validateId(fileId, "file ID");
    size = this.validateSize(size);
    if (typeof storedName !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i.test(storedName)) {
      throw new FileStorageQuotaError("Invalid orphaned stored-object name.", "INVALID_STORED_NAME");
    }
    if (contentSha256 !== null &&
        (typeof contentSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(contentSha256))) {
      throw new FileStorageQuotaError("Invalid orphaned object checksum.", "INVALID_CONTENT_HASH");
    }

    const operationId = randomUUID();
    const now = new Date().toISOString();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare(`
        INSERT INTO file_storage_operations (
          operation_id, operation_type, file_id, stored_name,
          size, content_sha256, status, created_at, updated_at
        ) VALUES (?, 'delete', ?, ?, ?, ?, 'pending_delete', ?, ?)
      `).run(operationId, fileId, storedName, size, contentSha256, now, now);
      this.database.prepare(`
        INSERT INTO file_object_cleanup_outbox (
          id, operation_id, stored_name, status, available_at, created_at
        ) VALUES (?, ?, ?, 'pending', ?, ?)
      `).run(randomUUID(), operationId, storedName, now, now);
      this.recordCommittedWrite();
      this.database.exec("COMMIT");
      return { success: true, cleanupQueued: true, operationId };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  deleteFileAndQueueCleanup({ ownerId, projectId, fileId } = {}) {
    ownerId = this.validateId(ownerId, "owner ID");
    projectId = this.validateId(projectId, "project ID");
    fileId = this.validateId(fileId, "file ID");

    this.database.exec("BEGIN IMMEDIATE");
    try {
      const file = this.database.prepare(`
        SELECT id, owner_id, project_id, stored_name, size, content_sha256
        FROM stored_files
        WHERE id = ? AND owner_id = ? AND project_id = ?
      `).get(fileId, ownerId, projectId);
      if (!file) {
        this.database.exec("COMMIT");
        return { success: false };
      }

      this.ensureUsage(ownerId, projectId);
      const usage = this.database.prepare(`
        SELECT used_bytes, used_files FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);
      if (Number(usage.used_bytes) < Number(file.size) || Number(usage.used_files) < 1) {
        throw new FileStorageQuotaError("File metadata and quota usage are inconsistent.", "INVALID_USAGE_RELEASE");
      }

      const operationId = randomUUID();
      const now = new Date().toISOString();
      const removed = this.database.prepare(`
        DELETE FROM stored_files WHERE id = ? AND owner_id = ? AND project_id = ?
      `).run(fileId, ownerId, projectId);
      if (Number(removed.changes) !== 1) {
        throw new FileStorageQuotaError("File metadata changed during deletion.", "FILE_DELETE_CONFLICT");
      }

      this.database.prepare(`
        UPDATE project_file_usage
        SET used_bytes = used_bytes - ?, used_files = used_files - 1, updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(Number(file.size), now, ownerId, projectId);

      this.database.prepare(`
        INSERT INTO file_storage_operations (
          operation_id, operation_type, file_id, stored_name,
          size, content_sha256, status, created_at, updated_at
        ) VALUES (?, 'delete', ?, ?, ?, ?, 'pending_delete', ?, ?)
      `).run(operationId, fileId, file.stored_name, Number(file.size),
        file.content_sha256 ?? null, now, now);

      this.database.prepare(`
        INSERT INTO file_object_cleanup_outbox (
          id, operation_id, stored_name, status, available_at, created_at
        ) VALUES (?, ?, ?, 'pending', ?, ?)
      `).run(randomUUID(), operationId, file.stored_name, now, now);

      this.recordCommittedWrite();
      this.database.exec("COMMIT");
      return { success: true, cleanupQueued: true, operationId };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  releaseStorage(options, projectId, size) {
    let ownerId;

    if (options && typeof options === "object" && !Array.isArray(options)) {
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

      if (usage.used_bytes < size || usage.used_files < 1) {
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

      this.recordCommittedWrite();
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
        "Valid reconciliation details are required.",
        "INVALID_RECONCILIATION"
      );
    }

    const ownerId = this.validateId(options.ownerId, "owner ID");
    const projectId = this.validateId(options.projectId, "project ID");

    const usedBytes = options.usedBytes;
    const usedFiles = options.usedFiles;

    if (
      !Number.isSafeInteger(usedBytes) ||
      usedBytes < 0 ||
      !Number.isSafeInteger(usedFiles) ||
      usedFiles < 0
    ) {
      throw new FileStorageQuotaError(
        "Reconciled usage must contain non-negative safe integers.",
        "INVALID_RECONCILIATION"
      );
    }

    this.database.exec("BEGIN IMMEDIATE");

    try {
      this.ensureUsage(ownerId, projectId);

      const current = this.database.prepare(`
        SELECT
          used_bytes,
          used_files,
          reserved_bytes,
          reserved_files
        FROM project_file_usage
        WHERE owner_id = ? AND project_id = ?
      `).get(ownerId, projectId);

      const projectQuota = this.getQuota(ownerId, projectId);

      if (
        usedBytes + current.reserved_bytes > projectQuota.maxBytes ||
        usedFiles + current.reserved_files > projectQuota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Reconciled usage exceeds the project quota.",
          "INVALID_RECONCILIATION"
        );
      }

      const ownerUsage = this.getOwnerUsage(ownerId);
      const ownerQuota = this.getOwnerQuota(ownerId);

      const otherProjectBytes =
        ownerUsage.usedBytes - current.used_bytes;

      const otherProjectFiles =
        ownerUsage.usedFiles - current.used_files;

      if (
        otherProjectBytes + usedBytes + ownerUsage.reservedBytes >
          ownerQuota.maxBytes ||
        otherProjectFiles + usedFiles + ownerUsage.reservedFiles >
          ownerQuota.maxFiles
      ) {
        throw new FileStorageQuotaError(
          "Reconciled usage exceeds the owner quota.",
          "INVALID_RECONCILIATION"
        );
      }

      this.database.prepare(`
        UPDATE project_file_usage
        SET used_bytes = ?, used_files = ?, updated_at = ?
        WHERE owner_id = ? AND project_id = ?
      `).run(
        usedBytes,
        usedFiles,
        new Date().toISOString(),
        ownerId,
        projectId
      );

      this.recordCommittedWrite();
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
    // A caller-supplied connection is shared with file metadata storage.
    // Only close connections created and owned by this quota instance.
    if (this.database && this.ownsDatabase) {
      this.database.close();
      this.database = null;
    }
  }
}
