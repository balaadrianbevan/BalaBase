/*
 * BALABASE PLATFORM-WIDE DATABASE RECOVERY COORDINATOR
 * Version: 1.1.0
 * Restores every registered database from one verified backup-set manifest,
 * plus its paired file snapshot, into an isolated workspace. No cutover.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const RESOURCE_PREFIX = "platform:all-registered-databases:";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !rel.startsWith(sep);
}
function validateTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0 || targets.length > 64) throw new TypeError("A bounded set of registered database targets is required.");
  const map = new Map();
  for (const target of targets) {
    if (!target || typeof target.id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(target.id) || map.has(target.id) ||
        !Array.isArray(target.requiredTables) || target.requiredTables.some(name => typeof name !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(name))) {
      throw new TypeError("A registered database target is invalid or duplicated.");
    }
    map.set(target.id, Object.freeze({ id: target.id, requiredTables: Object.freeze([...target.requiredTables]) }));
  }
  if (!map.has("file-metadata")) throw new Error("Platform recovery requires the registered file-metadata database target.");
  return map;
}
function validateRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("A platform recovery request is required.");
  for (const key of Object.keys(input)) if (!["backupSetId", "backupSetSha256"].includes(key)) throw new Error("Unsupported platform recovery field: " + key);
  if (typeof input.backupSetId !== "string" || !UUID.test(input.backupSetId)) throw new TypeError("A valid backup-set ID is required.");
  if (typeof input.backupSetSha256 !== "string" || !SHA256.test(input.backupSetSha256)) throw new TypeError("A trusted backup-set SHA-256 is required.");
  return Object.freeze({ backupSetId: input.backupSetId, backupSetSha256: input.backupSetSha256.toLowerCase() });
}
function validateAuthorization(value, request) {
  const resourceId = RESOURCE_PREFIX + request.backupSetId + ":" + request.backupSetSha256;
  if (!value || value.consumed !== true || value.action !== "platform.database.restore" || value.projectId !== null ||
      typeof value.authorizationId !== "string" || !value.authorizationId.trim() ||
      typeof value.principalId !== "string" || !value.principalId.trim() ||
      typeof value.operatorReference !== "string" || !value.operatorReference.trim() ||
      value.confirmation !== "RESTORE_ALL_DATABASES" || value.resourceId !== resourceId) {
    throw new Error("A consumed platform restore authorization bound to this backup set is required.");
  }
  return value;
}

export class PlatformDatabaseRestoreCoordinator {
  constructor(options = {}) {
    if (typeof options.objectStorage?.getObject !== "function") throw new TypeError("Remote backup-set manifest storage is required.");
    if (typeof options.restoreService?.restoreDatabase !== "function" || typeof options.restoreService?.restoreFileSnapshot !== "function") throw new TypeError("A verified remote database and file restore service is required.");
    if (typeof options.workspaceManager?.create !== "function" || typeof options.workspaceManager?.cleanup !== "function") throw new TypeError("A server-owned restore workspace manager is required.");
    this.objectStorage = options.objectStorage;
    this.restoreService = options.restoreService;
    this.workspaceManager = options.workspaceManager;
    this.targets = validateTargets(options.targets);
  }

  validateRequest(input) { return validateRequest(input); }

  async #loadBackupSet(request) {
    const key = "backup-sets/" + request.backupSetId + "/manifest.json";
    const object = await this.objectStorage.getObject({ key });
    const bytes = Buffer.from(object.body);
    const sha256 = digest(bytes);
    if (sha256 !== request.backupSetSha256 || object.sha256 !== sha256) throw new Error("Backup-set manifest SHA-256 verification failed.");
    let manifest;
    try { manifest = JSON.parse(bytes.toString("utf8")); } catch { throw new Error("Backup-set manifest is invalid JSON."); }
    if (!manifest || manifest.version !== 1 || manifest.backupSetId !== request.backupSetId ||
        manifest.consistency?.mode !== "sequential-coordinated" || manifest.consistency.atomicSnapshot !== false ||
        !Array.isArray(manifest.targets) || manifest.targets.length !== this.targets.size ||
        !manifest.fileSnapshot || !UUID.test(manifest.fileSnapshot.snapshotId ?? "") ||
        typeof manifest.fileSnapshot.manifestKey !== "string" ||
        !SHA256.test(manifest.fileSnapshot.manifestSha256 ?? "")) {
      throw new Error("Backup-set manifest schema or target coverage is invalid.");
    }
    const backups = new Map();
    for (const item of manifest.targets) {
      const target = this.targets.get(item?.targetId);
      if (!target || backups.has(item.targetId) ||
          typeof item.key !== "string" ||
          !new RegExp("^database/" + item.targetId + "/[A-Za-z0-9._-]+\\.sqlite$").test(item.key) ||
          !SHA256.test(item.sha256 ?? "")) {
        throw new Error("Backup-set manifest contains an unknown or invalid database target.");
      }
      backups.set(item.targetId, Object.freeze({ key: item.key, sha256: item.sha256.toLowerCase() }));
    }
    for (const id of this.targets.keys()) if (!backups.has(id)) throw new Error("Backup-set manifest is missing a registered database: " + id);

    const metadata = backups.get("file-metadata");
    const fileSnapshot = manifest.fileSnapshot;
    if (fileSnapshot.databaseBackupKey !== metadata.key ||
        fileSnapshot.databaseBackupSha256 !== metadata.sha256 ||
        fileSnapshot.manifestKey !== "file-snapshots/" + fileSnapshot.snapshotId + "/snapshot-manifest.json") {
      throw new Error("Backup-set file snapshot is not paired to its file-metadata database backup.");
    }
    const fileManifestObject = await this.objectStorage.getObject({ key: fileSnapshot.manifestKey });
    const fileManifestBytes = Buffer.from(fileManifestObject.body);
    const fileManifestSha = digest(fileManifestBytes);
    if (fileManifestSha !== fileSnapshot.manifestSha256.toLowerCase() || fileManifestObject.sha256 !== fileManifestSha) {
      throw new Error("Paired remote file snapshot manifest verification failed.");
    }
    const fileManifest = JSON.parse(fileManifestBytes.toString("utf8"));
    if (fileManifest.snapshotId !== fileSnapshot.snapshotId ||
        fileManifest.remoteDatabaseBackupKey !== metadata.key ||
        fileManifest.databaseBackupSha256 !== metadata.sha256) {
      throw new Error("Paired file snapshot manifest does not match the backup set.");
    }
    return Object.freeze({ manifest, backups, fileSnapshot });
  }

  async restore(input = {}) {
    const request = this.validateRequest(input.request);
    const authorization = validateAuthorization(input.authorization, request);
    const backupSet = await this.#loadBackupSet(request);
    const workspace = this.workspaceManager.create();
    if (!workspace || typeof workspace.id !== "string" || typeof workspace.directoryPath !== "string" || typeof workspace.fileDestinationPath !== "string") {
      throw new Error("Restore workspace manager returned an invalid workspace.");
    }
    const root = resolve(workspace.directoryPath);
    const databaseDirectory = join(root, "databases");
    const restored = {};
    try {
      mkdirSync(databaseDirectory, { recursive: false, mode: 0o700 });
      for (const [targetId, target] of this.targets) {
        const backup = backupSet.backups.get(targetId);
        const destinationPath = resolve(databaseDirectory, targetId + ".sqlite");
        if (!inside(root, destinationPath)) throw new Error("A database restore destination escaped its workspace.");
        const result = await this.restoreService.restoreDatabase({
          key: backup.key,
          expectedSha256: backup.sha256,
          destinationPath,
          requiredTables: target.requiredTables
        });
        if (result?.success !== true || result.isolated !== true || result.sha256 !== backup.sha256 ||
            result.integrityCheck !== "ok" || result.requiredTablesPresent !== true ||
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
      const metadata = backupSet.backups.get("file-metadata");
      const files = await this.restoreService.restoreFileSnapshot({
        snapshotId: backupSet.fileSnapshot.snapshotId,
        databaseBackupKey: metadata.key,
        databaseBackupSha256: metadata.sha256,
        destinationPath: workspace.fileDestinationPath
      });
      if (files?.success !== true || files.verified !== true || files.isolated !== true ||
          files.databaseBackupKey !== metadata.key || files.databaseBackupSha256 !== metadata.sha256) {
        throw new Error("File snapshot does not match the restored file-metadata database.");
      }
      return Object.freeze({
        success: true,
        isolated: true,
        cutoverPerformed: false,
        restoreWorkspaceId: workspace.id,
        authorizationId: authorization.authorizationId,
        operatorReference: authorization.operatorReference,
        backupSetId: request.backupSetId,
        backupSetSha256: request.backupSetSha256,
        consistency: backupSet.manifest.consistency,
        databases: Object.freeze(restored),
        files: Object.freeze({
          snapshotId: backupSet.fileSnapshot.snapshotId,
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
