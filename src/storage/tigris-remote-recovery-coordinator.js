/*
 * BALABASE TIGRIS REMOTE RECOVERY COORDINATOR
 * Version: 1.0.0
 * Coordinates paired database and file-content recovery into isolated paths.
 * FOR THE GLORY OF YAHUAH
 */
import { existsSync, rmSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const DATABASE_KEY = /^database\/file-metadata\/[A-Za-z0-9._-]+\.sqlite$/;
const SNAPSHOT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;

function contains(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}
function overlaps(left, right) {
  return contains(left, right) || contains(right, left);
}
function requireText(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(label + " is required.");
  }
  return value;
}

export class TigrisRemoteRecoveryCoordinator {
  constructor(options = {}) {
    if (typeof options.restoreService?.restoreDatabase !== "function" ||
        typeof options.restoreService?.restoreFileSnapshot !== "function") {
      throw new TypeError("A paired Tigris remote restore service is required.");
    }
    this.restoreService = options.restoreService;
  }

  async restore(input = {}) {
    const request = input.request ?? {};
    const authorization = input.authorization ?? {};
    const authorizationId = requireText(authorization.authorizationId, "Consumed authorization ID");
    requireText(authorization.principalId, "Trusted principal ID");
    requireText(authorization.projectId, "Trusted project ID");

    if (!SNAPSHOT_ID.test(request.snapshotId ?? "")) {
      throw new TypeError("A valid file snapshot ID is required.");
    }
    if (!DATABASE_KEY.test(request.databaseBackupKey ?? "")) {
      throw new TypeError("A file-metadata database backup key is required.");
    }
    if (!SHA256.test(request.databaseBackupSha256 ?? "")) {
      throw new TypeError("A trusted database backup SHA-256 is required.");
    }

    const databaseBackupSha256 = request.databaseBackupSha256.toLowerCase();
    const databaseDestinationPath = resolve(requireText(request.databaseDestinationPath, "Database restore destination"));
    const fileDestinationPath = resolve(requireText(request.fileDestinationPath, "File restore destination"));
    if (overlaps(databaseDestinationPath, fileDestinationPath)) {
      throw new Error("Database and file restore destinations must be separate and non-overlapping.");
    }
    if (existsSync(databaseDestinationPath) || existsSync(fileDestinationPath)) {
      throw new Error("Both isolated restore destinations must be new and empty.");
    }

    let databaseResult;
    try {
      databaseResult = await this.restoreService.restoreDatabase({
        key: request.databaseBackupKey,
        expectedSha256: databaseBackupSha256,
        destinationPath: databaseDestinationPath,
        requiredTables: ["stored_files"]
      });
      if (databaseResult?.success !== true ||
          databaseResult.sha256 !== databaseBackupSha256 ||
          databaseResult.isolated !== true) {
        throw new Error("Paired file-metadata database restore was not verified.");
      }

      const fileResult = await this.restoreService.restoreFileSnapshot({
        snapshotId: request.snapshotId,
        databaseBackupKey: request.databaseBackupKey,
        databaseBackupSha256,
        destinationPath: fileDestinationPath
      });
      if (fileResult?.success !== true ||
          fileResult.verified !== true ||
          fileResult.isolated !== true ||
          fileResult.databaseBackupKey !== request.databaseBackupKey ||
          fileResult.databaseBackupSha256 !== databaseBackupSha256) {
        throw new Error("Paired file-content restore was not verified against the metadata database.");
      }

      return Object.freeze({
        success: true,
        isolated: true,
        cutoverPerformed: false,
        authorizationId,
        database: databaseResult,
        files: fileResult
      });
    } catch (error) {
      if (existsSync(fileDestinationPath)) {
        try { rmSync(fileDestinationPath, { recursive: true, force: true }); } catch {}
      }
      if (databaseResult?.success === true && existsSync(databaseDestinationPath)) {
        try { rmSync(databaseDestinationPath, { force: true }); } catch {}
      }
      throw error;
    }
  }
}
