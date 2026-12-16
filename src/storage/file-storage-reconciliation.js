
/*
 * BALABASE FILE STORAGE RECONCILIATION
 * Module: Storage Usage Consistency Reports
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 * Runtime: Node.js 22.13+
 */

export class FileStorageReconciliationError extends Error {
  constructor(
    message,
    code = "FILE_STORAGE_RECONCILIATION_ERROR"
  ) {
    super(message);
    this.name = "FileStorageReconciliationError";
    this.code = code;
  }
}

function validateDatabase(database, label) {
  if (
    !database ||
    typeof database.prepare !== "function"
  ) {
    throw new TypeError(
      `A valid ${label} database is required.`
    );
  }
}

function projectKey(ownerId, projectId) {
  return `${ownerId.length}:${ownerId}${projectId}`;
}

function toNumber(value) {
  const number = Number(value ?? 0);

  if (!Number.isSafeInteger(number) || number < 0) {
    throw new FileStorageReconciliationError(
      "A storage database contains an invalid usage value.",
      "INVALID_USAGE_VALUE"
    );
  }

  return number;
}

export class BalaBaseFileStorageReconciliation {
  constructor(options = {}) {
    this.fileStorage = options.fileStorage;
    this.quota = options.quota;
    this.integrity = options.integrity || null;

    if (
      !this.fileStorage ||
      !this.quota
    ) {
      throw new TypeError(
        "File storage and quota services are required."
      );
    }

    validateDatabase(
      this.fileStorage.database,
      "file storage"
    );

    validateDatabase(
      this.quota.database,
      "quota"
    );

    if (
      this.integrity &&
      typeof this.integrity.audit !== "function"
    ) {
      throw new TypeError(
        "The integrity service must provide an audit method."
      );
    }
  }

  readFileUsage() {
    return this.fileStorage.database.prepare(`
      SELECT
        owner_id,
        project_id,
        COUNT(*) AS file_count,
        COALESCE(SUM(size), 0) AS used_bytes
      FROM stored_files
      GROUP BY owner_id, project_id
    `).all();
  }

  readQuotaUsage() {
    return this.quota.database.prepare(`
      SELECT
        owner_id,
        project_id,
        used_bytes,
        used_files,
        reserved_bytes,
        reserved_files
      FROM project_file_usage
    `).all();
  }

  readReservationUsage() {
    return this.quota.database.prepare(`
      SELECT
        owner_id,
        project_id,
        COUNT(*) AS reservation_count,
        COALESCE(SUM(size), 0) AS reserved_bytes
      FROM file_upload_reservations
      GROUP BY owner_id, project_id
    `).all();
  }

  async preview() {
    let integrityReport = null;

    if (this.integrity) {
      integrityReport = await this.integrity.audit();
    }

    const fileRows = this.readFileUsage();
    const quotaRows = this.readQuotaUsage();
    const reservationRows = this.readReservationUsage();

    const projects = new Map();

    function ensureProject(ownerId, projectId) {
      const key = projectKey(ownerId, projectId);

      if (!projects.has(key)) {
        projects.set(key, {
          ownerId,
          projectId,
          expectedBytes: 0,
          expectedFiles: 0,
          recordedBytes: 0,
          recordedFiles: 0,
          reservedBytes: 0,
          reservedFiles: 0,
          reservationBytes: 0,
          reservationFiles: 0,
          hasUsageRecord: false
        });
      }

      return projects.get(key);
    }

    for (const row of fileRows) {
      const project = ensureProject(
        row.owner_id,
        row.project_id
      );

      project.expectedBytes = toNumber(row.used_bytes);
      project.expectedFiles = toNumber(row.file_count);
    }

    for (const row of quotaRows) {
      const project = ensureProject(
        row.owner_id,
        row.project_id
      );

      project.hasUsageRecord = true;
      project.recordedBytes = toNumber(row.used_bytes);
      project.recordedFiles = toNumber(row.used_files);
      project.reservedBytes = toNumber(row.reserved_bytes);
      project.reservedFiles = toNumber(row.reserved_files);
    }

    for (const row of reservationRows) {
      const project = ensureProject(
        row.owner_id,
        row.project_id
      );

      project.reservationBytes = toNumber(row.reserved_bytes);
      project.reservationFiles = toNumber(row.reservation_count);
    }

    const reports = [];

    for (const project of projects.values()) {
      const integrityIssues = [];

      if (integrityReport) {
        for (const file of integrityReport.missingFiles || []) {
          if (
            file.ownerId === project.ownerId &&
            file.projectId === project.projectId
          ) {
            integrityIssues.push({
              type: "MISSING_PHYSICAL_FILE",
              fileId: file.fileId
            });
          }
        }

        for (const file of integrityReport.sizeMismatches || []) {
          const record = this.fileStorage.database.prepare(`
            SELECT owner_id, project_id
            FROM stored_files
            WHERE id = ?
          `).get(file.fileId);

          if (
            record &&
            record.owner_id === project.ownerId &&
            record.project_id === project.projectId
          ) {
            integrityIssues.push({
              type: "FILE_SIZE_MISMATCH",
              fileId: file.fileId
            });
          }
        }

        for (const file of integrityReport.invalidStoredNames || []) {
          const record = this.fileStorage.database.prepare(`
            SELECT owner_id, project_id
            FROM stored_files
            WHERE id = ?
          `).get(file.fileId);

          if (
            record &&
            record.owner_id === project.ownerId &&
            record.project_id === project.projectId
          ) {
            integrityIssues.push({
              type: "INVALID_STORED_FILENAME",
              fileId: file.fileId
            });
          }
        }
      }

      const usageMismatch =
        project.expectedBytes !== project.recordedBytes ||
        project.expectedFiles !== project.recordedFiles;

      const reservationMismatch =
        project.reservationBytes !== project.reservedBytes ||
        project.reservationFiles !== project.reservedFiles;

      const issues = [];

      if (!project.hasUsageRecord) {
        issues.push("MISSING_QUOTA_USAGE_RECORD");
      }

      if (usageMismatch) {
        issues.push("FILE_USAGE_MISMATCH");
      }

      if (reservationMismatch) {
        issues.push("RESERVATION_USAGE_MISMATCH");
      }

      if (integrityIssues.length > 0) {
        issues.push("PHYSICAL_FILE_INTEGRITY_ISSUES");
      }

      reports.push({
        ownerId: project.ownerId,
        projectId: project.projectId,

        expected: {
          usedBytes: project.expectedBytes,
          usedFiles: project.expectedFiles
        },

        recorded: {
          usedBytes: project.recordedBytes,
          usedFiles: project.recordedFiles,
          reservedBytes: project.reservedBytes,
          reservedFiles: project.reservedFiles
        },

        reservations: {
          reservedBytes: project.reservationBytes,
          reservedFiles: project.reservationFiles
        },

        usageMismatch,
        reservationMismatch,
        integrityIssues,
        issues,

        consistent: issues.length === 0,

        eligibleForFutureRepair: (
          project.hasUsageRecord &&
          !reservationMismatch &&
          integrityIssues.length === 0
        )
      });
    }

    const inconsistentProjects = reports.filter(
      report => !report.consistent
    );

    return {
      success: true,
      mode: "DRY_RUN",
      generatedAt: new Date().toISOString(),

      summary: {
        projectsChecked: reports.length,
        consistentProjects:
          reports.length - inconsistentProjects.length,
        inconsistentProjects: inconsistentProjects.length,
        projectsEligibleForFutureRepair: reports.filter(
          report => report.eligibleForFutureRepair
        ).length,
        integrityChecked: Boolean(integrityReport)
      },

      projects: reports,

      integritySummary: integrityReport?.summary || null,

      changesApplied: false
    };
  }
}
