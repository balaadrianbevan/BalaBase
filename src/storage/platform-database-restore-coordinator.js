/*
 * BALABASE PLATFORM-WIDE DATABASE RECOVERY COORDINATOR
 * Version: 1.0.0
 * Restores every registered database and the paired file snapshot
 * into a server-owned isolated workspace. Never performs cutover.
 * FOR THE GLORY OF YAHUAH
 */
import { mkdirSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const RESOURCE_PREFIX = "platform:all-registered-databases:";

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !rel.startsWith(sep);
}

function validateTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0 || targets.length > 64) {
    throw new TypeError("A bounded set of registered database targets is required.");
  }
  const map = new Map();
  for (const target of targets) {
    if (!target || typeof target.id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(target.id) ||
        map.has(target.id) || !Array.isArray(target.requiredTables) ||
        target.requiredTables.some(name => typeof name !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(name))) {
      throw new TypeError("A registered database target is invalid or duplicated.");
    }
    map.set(target.id, Object.freeze({ id: target.id, requiredTables: Object.freeze([...target.requiredTables]) }));
  }
  if (!map.has("file-metadata")) {
    throw new Error("Platform recovery requires the registered file-metadata database target.");
  }
  return map;
}

function validateRequest(input, targets) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("A platform recovery request is required.");
  for (const key of Object.keys(input)) {
    if (!["snapshotId", "databaseBackups"].includes(key)) throw new Error("Unsupported platform recovery field: " + key);
  }
  if (typeof input.snapshotId !== "string" || !UUID.test(input.snapshotId)) throw new TypeError("A valid file snapshot ID is required.");
  if (!Array.isArray(input.databaseBackups) || input.databaseBackups.length !== targets.size) {
    throw new Error("The request must identify every registered database backup exactly once.");
  }
  const backups = new Map();
  for (const item of input.databaseBackups) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new TypeError("A database backup descriptor is invalid.");
    for (const key of Object.keys(item)) if (!["targetId", "key", "sha256"].includes(key)) throw new Error("Unsupported database backup descriptor field: " + key);
    const target = targets.get(item.targetId);
    if (!target || backups.has(item.targetId)) throw new Error("Unknown or duplicate database backup target.");
    if (typeof item.key !== "string" || !new RegExp("^database/" + item.targetId + "/[A-Za-z0-9._-]+\\.sqlite$").test(item.key)) throw new TypeError("A backup object key does not match its registered target.");
    if (typeof item.sha256 !== "string" || !SHA256.test(item.sha256)) throw new TypeError("A trusted backup SHA-256 is required.");
    backups.set(item.targetId, Object.freeze({ targetId: item.targetId, key: item.key, sha256: item.sha256.toLowerCase() }));
  }
  for (const id of targets.keys()) if (!backups.has(id)) throw new Error("A registered database backup is missing: " + id);
  return Object.freeze({ snapshotId: input.snapshotId, databaseBackups: backups });
}

function validateAuthorization(value, snapshotId) {
  if (!value || value.consumed !== true || value.action !== "platform.database.restore" ||
      value.projectId !== null || typeof value.authorizationId !== "string" ||
      !value.authorizationId.trim() || typeof value.principalId !== "string" ||
      !value.principalId.trim() || typeof value.operatorReference !== "string" ||
      !value.operatorReference.trim() || value.confirmation !== "RESTORE_ALL_DATABASES" ||
      value.resourceId !== RESOURCE_PREFIX + snapshotId) {
    throw new Error("A consumed platform-wide restore authorization bound to this snapshot is required.");
  }
  return value;
}

export class PlatformDatabaseRestoreCoordinator {
  constructor(options = {}) {
    if (typeof options.restoreService?.restoreDatabase !== "function" ||
        typeof options.restoreService?.restoreFileSnapshot !== "function") {
      throw new TypeError("A verified remote database and file restore service is required.");
    }
    if (typeof options.workspaceManager?.create !== "function" ||
        typeof options.workspaceManager?.cleanup !== "function") {
      throw new TypeError("A server-owned restore workspace manager is required.");
    }
    this.restoreService = options.restoreService;
    this.workspaceManager = options.workspaceManager;
    this.targets = validateTargets(options.targets);
  }

  validateRequest(input) {
    return validateRequest(input, this.targets);
  }

  async restore(input = {}) {
    const request = this.validateRequest(input.request);
    const authorization = validateAuthorization(input.authorization, request.snapshotId);
    const workspace = this.workspaceManager.create();
    if (!workspace || typeof workspace.id !== "string" || typeof workspace.directoryPath !== "string") {
      throw new Error("Restore workspace manager returned an invalid workspace.");
    }
    const root = resolve(workspace.directoryPath);
    const databaseDirectory = join(root, "databases");
    const restored = {};
    try {
      mkdirSync(databaseDirectory, { recursive: false, mode: 0o700 });
      for (const [targetId, target] of this.targets) {
        const backup = request.databaseBackups.get(targetId);
        const destinationPath = resolve(databaseDirectory, targetId + ".sqlite");
        if (!inside(root, destinationPath)) throw new Error("A database restore destination escaped its workspace.");
        const result = await this.restoreService.restoreDatabase({
          key: backup.key,
          expectedSha256: backup.sha256,
          destinationPath,
          requiredTables: target.requiredTables
        });
        if (result?.success !== true || result.isolated !== true ||
            result.sha256 !== backup.sha256 || result.integrityCheck !== "ok" ||
            result.requiredTablesPresent !== true ||
            !Array.isArray(result.foreignKeyErrors) || result.foreignKeyErrors.length !== 0) {
          throw new Error("Database restore verification failed for target: " + targetId);
        }
        restored[targetId] = Object.freeze({
          key: backup.key,
          sha256: result.sha256,
          sizeBytes: result.sizeBytes,
          integrityCheck: result.integrityCheck,
          requiredTablesPresent: result.requiredTablesPresent,
          foreignKeyErrors: result.foreignKeyErrors
        });
      }
      const metadataBackup = request.databaseBackups.get("file-metadata");
      const files = await this.restoreService.restoreFileSnapshot({
        snapshotId: request.snapshotId,
        databaseBackupKey: metadataBackup.key,
        databaseBackupSha256: metadataBackup.sha256,
        destinationPath: workspace.fileDestinationPath
      });
      if (files?.success !== true || files.verified !== true || files.isolated !== true ||
          files.databaseBackupKey !== metadataBackup.key ||
          files.databaseBackupSha256 !== metadataBackup.sha256) {
        throw new Error("File snapshot does not match the restored file-metadata database.");
      }
      return Object.freeze({
        success: true,
        isolated: true,
        cutoverPerformed: false,
        restoreWorkspaceId: workspace.id,
        authorizationId: authorization.authorizationId,
        operatorReference: authorization.operatorReference,
        snapshotId: request.snapshotId,
        databases: Object.freeze(restored),
        files: Object.freeze({
          snapshotId: request.snapshotId,
          fileCount: files.fileCount,
          totalBytes: files.totalBytes,
          verified: true
        })
      });
    } catch (error) {
      try { this.workspaceManager.cleanup(workspace.id); } catch {}
      throw error;
    }
  }
}
