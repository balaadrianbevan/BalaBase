/*
 * BALABASE MULTI-DATABASE BACKUP SUITE
 * Version: 1.1.0
 * Coordinates a complete registered-target backup cycle and publishes
 * a read-after-write-verified backup-set manifest when remote storage exists.
 * Database copies remain sequential, not an atomic cross-database snapshot.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createDatabaseBackupRuntime } from "./database-backup-runtime.js";

const TARGET_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const DEFAULT_REQUIRED_TABLES = Object.freeze({
  core: ["database_collections", "database_records"],
  users: ["users"],
  sessions: ["sessions"],
  projects: ["projects", "project_members"],
  "file-metadata": ["stored_files"],
  "file-quotas": ["project_file_quotas", "project_file_usage", "owner_file_quotas", "file_upload_reservations"],
  "migration-audit": ["database_shard_migration_recovery_audit"]
});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export const REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES = Object.freeze({
  database_collections: ["id","user_id","project_id","name","description","fields_json","schema_version","database_version","created_at","updated_at"],
  database_records: ["id","collection_id","user_id","project_id","data_json","created_at","updated_at"],
  users: ["id","email","normalized_email","password_hash","status","email_verified_at","created_at","updated_at"],
  sessions: ["token_hash","user_id","created_at","expires_at"],
  projects: ["id","name","owner_user_id","created_at","updated_at"],
  project_members: ["project_id","user_id","role","created_at"],
  stored_files: ["id","owner_id","project_id","original_name","stored_name","content_type","size","created_at"],
  project_file_quotas: ["owner_id","project_id","max_bytes","max_files","updated_at"],
  project_file_usage: ["owner_id","project_id","used_bytes","used_files","reserved_bytes","reserved_files","updated_at"],
  owner_file_quotas: ["owner_id","max_bytes","max_files","updated_at"],
  file_upload_reservations: ["id","owner_id","project_id","size","created_at","expires_at"],
  file_upload_reservation_outcomes: ["reservation_id","owner_id","project_id","size","outcome","resolved_at"],
  file_operation_outbox: ["id","operation_type","owner_id","project_id","file_id","stored_name","size","release_quota","reservation_id","status","attempts","available_at","lease_until","lease_token","last_error","created_at","completed_at"],
  file_quota_releases: ["operation_id","owner_id","project_id","released_bytes","created_at"],
  database_shard_migration_recovery_audit: ["id","actor_user_id","project_id","resource_id","event_type","permission","decision","outcome","error_code","metadata_json","created_at"],
  balabase_recovery_watermark: ["singleton_id","committed_sequence","last_transaction_id","committed_at"]
});

export function validatePostgresPlatformSnapshot(snapshotResult) {
  const snapshot = snapshotResult?.snapshot;
  if (snapshotResult?.success !== true || !snapshot ||
      snapshot.version !== 1 ||
      typeof snapshot.snapshotId !== "string" ||
      snapshot.snapshotId !== snapshotResult.snapshotId ||
      typeof snapshot.sourceSchema !== "string" ||
      !/^[a-z][a-z0-9_]{0,62}$/.test(snapshot.sourceSchema) ||
      snapshot.sourceSchema !== snapshotResult.sourceSchema ||
      snapshot.consistency !== "repeatable_read_read_only" ||
      snapshotResult.consistency !== snapshot.consistency ||
      !Number.isFinite(Date.parse(snapshot.createdAt)) ||
      snapshotResult.createdAt !== snapshot.createdAt ||
      !Array.isArray(snapshot.tables) ||
      snapshot.tables.length !== Object.keys(REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES).length ||
      !Buffer.isBuffer(snapshotResult.bytes) ||
      digest(snapshotResult.bytes) !== snapshotResult.sha256 ||
      snapshotResult.sizeBytes !== snapshotResult.bytes.length ||
      !snapshotResult.bytes.equals(Buffer.from(JSON.stringify(snapshot)))) {
    throw new Error("PostgreSQL platform snapshot metadata or serialized integrity is invalid.");
  }

  const expectedNames = Object.keys(REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES);
  for (let index = 0; index < expectedNames.length; index++) {
    const expectedName = expectedNames[index];
    const table = snapshot.tables[index];
    const expectedColumns = REQUIRED_POSTGRES_PLATFORM_SNAPSHOT_TABLES[expectedName];
    if (!table || table.name !== expectedName ||
        !Array.isArray(table.columns) ||
        table.columns.length !== expectedColumns.length ||
        table.columns.some((column, columnIndex) => column !== expectedColumns[columnIndex]) ||
        !Array.isArray(table.rows) ||
        table.rows.some(row => !row || typeof row !== "object" ||
          Array.isArray(row) ||
          expectedColumns.some(column => !Object.hasOwn(row, column)))) {
      throw new Error("PostgreSQL platform snapshot is incomplete or has an invalid table contract: " + expectedName);
    }
  }

  const watermarkRows = snapshot.tables.at(-1).rows;
  const watermark = watermarkRows[0];
  const sequence = Number(watermark?.committed_sequence);
  if (watermarkRows.length !== 1 ||
      Number(watermark.singleton_id) !== 1 ||
      !Number.isSafeInteger(sequence) || sequence < 0 ||
      (sequence === 0 &&
        (watermark.last_transaction_id !== null || watermark.committed_at !== null)) ||
      (sequence > 0 &&
        (typeof watermark.last_transaction_id !== "string" ||
         !watermark.last_transaction_id ||
         !Number.isFinite(Date.parse(watermark.committed_at))))) {
    throw new Error("PostgreSQL platform snapshot is missing a valid committed-write watermark.");
  }
  return true;
}


async function publishBackupSet({ results, runtimes, targetDefinitions, objectStorage, startedAt, postgresFileStorageSnapshot = null }) {
  if (!objectStorage || typeof objectStorage.putObject !== "function" || typeof objectStorage.getObject !== "function") return null;
  if (!runtimes.has("file-metadata")) return null;

  const targets = [];
  for (const [id, result] of Object.entries(results)) {
    const runtime = runtimes.get(id);
    const status = runtime.getStatus();
    const remote = result?.backup?.remoteObject;
    if (result?.success !== true || !result.manifestEntry ||
        !remote || remote.key !== "database/" + id + "/" + remote.key.split("/").at(-1) ||
        remote.sha256 !== result.backup.sha256 ||
        status.remoteStorageVerified !== true) {
      throw new Error("A registered database backup is not remotely read-after-write verified: " + id);
    }
    targets.push({
      targetId: id,
      key: remote.key,
      sha256: remote.sha256,
      manifestId: result.manifestEntry.id,
      createdAt: result.manifestEntry.createdAt,
      ...(result.manifestEntry.recoveryWatermark
        ? { recoveryWatermark: result.manifestEntry.recoveryWatermark }
        : {})
    });
  }

  const coreTarget = targets.find(target => target.targetId === "core");
  if (!coreTarget?.recoveryWatermark || coreTarget.recoveryWatermark.version !== 1) {
    throw new Error("The core backup is missing its committed-write recovery watermark.");
  }

  const metadataResult = results["file-metadata"];
  const snapshot = runtimes.get("file-metadata").getStatus().fileSnapshot;
  const remoteSnapshot = snapshot?.remoteSnapshot;
  if (!metadataResult || !snapshot?.success || !remoteSnapshot?.success ||
      typeof remoteSnapshot.manifestKey !== "string" ||
      !Array.isArray(remoteSnapshot.uploaded)) {
    throw new Error("The paired remote file-content snapshot is not available.");
  }

  const fileManifestObject = await objectStorage.getObject({ key: remoteSnapshot.manifestKey });
  const fileManifestBytes = Buffer.from(fileManifestObject.body);
  const fileManifestSha256 = digest(fileManifestBytes);
  if (fileManifestObject.sha256 !== fileManifestSha256) {
    throw new Error("Remote file snapshot manifest read-after-write verification failed.");
  }
  const fileManifest = JSON.parse(fileManifestBytes.toString("utf8"));
  const metadataBackup = metadataResult.backup.remoteObject;
  if (fileManifest.snapshotId !== metadataResult.manifestEntry.id ||
      fileManifest.remoteDatabaseBackupKey !== metadataBackup.key ||
      fileManifest.databaseBackupSha256 !== metadataBackup.sha256 ||
      !Array.isArray(fileManifest.uploadedFiles) ||
      fileManifest.uploadedFiles.length !== remoteSnapshot.uploaded.length ||
      fileManifest.fileCount !== remoteSnapshot.fileCount ||
      fileManifest.totalBytes !== remoteSnapshot.totalBytes) {
    throw new Error("Remote file snapshot manifest is not paired to the metadata database backup.");
  }

  const manifestFiles = Array.isArray(fileManifest.files) ? fileManifest.files : [];
  const manifestUploads = fileManifest.uploadedFiles;
  if (!Array.isArray(manifestUploads) ||
      manifestFiles.length !== remoteSnapshot.uploaded.length ||
      manifestUploads.length !== remoteSnapshot.uploaded.length) {
    throw new Error("Remote file snapshot manifest entries do not match the uploaded file set.");
  }

  for (const uploaded of remoteSnapshot.uploaded) {
    const object = await objectStorage.getObject({ key: uploaded.key });
    const bytes = Buffer.from(object.body);
    const sha256 = digest(bytes);
    const storedName = uploaded.key.slice(("file-snapshots/" + fileManifest.snapshotId + "/").length);
    const manifestFile = manifestFiles.find(file => file?.storedName === storedName);
    const manifestUpload = manifestUploads.find(file => file?.key === uploaded.key);
    if (sha256 !== uploaded.sha256 || object.sha256 !== sha256 ||
        bytes.length !== uploaded.sizeBytes ||
        !manifestFile || manifestFile.sizeBytes !== uploaded.sizeBytes ||
        manifestFile.sha256 !== uploaded.sha256 ||
        !manifestUpload || manifestUpload.sizeBytes !== uploaded.sizeBytes ||
        manifestUpload.sha256 !== uploaded.sha256) {
      throw new Error("Remote file snapshot object or manifest failed read-after-write integrity verification.");
    }
  }

  const smokeFixture = snapshot.smokeFixture ?? null;
  if (smokeFixture !== null &&
      (smokeFixture.verified !== true ||
       typeof smokeFixture.key !== "string" ||
       !Number.isSafeInteger(smokeFixture.sizeBytes) ||
       smokeFixture.sizeBytes < 1 ||
       typeof smokeFixture.sha256 !== "string" ||
       !/^[a-f0-9]{64}$/i.test(smokeFixture.sha256) ||
       !remoteSnapshot.uploaded.some(file =>
         file.key === smokeFixture.key &&
         file.sizeBytes === smokeFixture.sizeBytes &&
         file.sha256 === smokeFixture.sha256
       ))) {
    throw new Error("The staging file-backup fixture is not present in the verified remote file snapshot.");
  }

  const backupSetId = randomUUID();
  const completedAt = new Date().toISOString();
  const manifest = {
    version: 1,
    backupSetId,
    createdAt: completedAt,
    consistency: {
      mode: "sequential-coordinated",
      atomicSnapshot: false,
      startedAt,
      completedAt
    },
    targets,
    fileSnapshot: {
      snapshotId: fileManifest.snapshotId,
      manifestKey: remoteSnapshot.manifestKey,
      manifestSha256: fileManifestSha256,
      databaseBackupKey: metadataBackup.key,
      databaseBackupSha256: metadataBackup.sha256,
      fileCount: fileManifest.fileCount,
      totalBytes: fileManifest.totalBytes,
      ...(smokeFixture ? { smokeFixture } : {})
    },
    ...(postgresFileStorageSnapshot ? { postgresFileStorageSnapshot } : {})
  };
  const key = "backup-sets/" + backupSetId + "/manifest.json";
  const body = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
  const uploaded = await objectStorage.putObject({
    key,
    body,
    contentType: "application/json"
  });
  const expectedSha256 = digest(body);
  if (uploaded?.key !== key || uploaded.sha256 !== expectedSha256 ||
      uploaded.sizeBytes !== body.length) {
    throw new Error("Remote backup-set manifest upload verification failed.");
  }
  const retrieved = await objectStorage.getObject({ key });
  const retrievedBytes = Buffer.from(retrieved.body);
  if (digest(retrievedBytes) !== expectedSha256 ||
      retrieved.sha256 !== expectedSha256 ||
      !retrievedBytes.equals(body)) {
    throw new Error("Remote backup-set manifest read-after-write verification failed.");
  }
  return Object.freeze({
    backupSetId,
    key,
    sha256: expectedSha256,
    targetCount: targets.length,
    createdAt: completedAt,
    consistency: manifest.consistency,
    fileSnapshot: manifest.fileSnapshot,
    postgresFileStorageSnapshot: manifest.postgresFileStorageSnapshot ?? null,
    verified: true
  });
}

export function createDatabaseBackupSuite(options = {}) {
  if (typeof options.backupDirectory !== "string" || !options.backupDirectory.trim()) {
    throw new TypeError("A backup directory is required.");
  }
  if (!Array.isArray(options.targets) || options.targets.length === 0) {
    throw new TypeError("At least one database backup target is required.");
  }

  const environment = options.environment ?? process.env;
  const postgresFileStorageBackupService = options.postgresFileStorageBackupService ?? null;
  if (postgresFileStorageBackupService !== null &&
      (typeof postgresFileStorageBackupService.createSnapshot !== "function" ||
       typeof postgresFileStorageBackupService.uploadSnapshot !== "function" ||
       typeof options.objectStorage?.putObject !== "function" ||
       typeof options.objectStorage?.getObject !== "function")) {
    throw new TypeError("PostgreSQL file storage backup requires snapshot, upload, and verified object storage methods.");
  }
  const seen = new Set();
  const runtimes = new Map();
  const targetDefinitions = new Map();
  const timerApi = options.timerApi ?? { setInterval, clearInterval };
  if (typeof timerApi.setInterval !== "function" || typeof timerApi.clearInterval !== "function") {
    throw new TypeError("A valid backup suite timer API is required.");
  }

  for (const target of options.targets) {
    if (!target || typeof target.id !== "string" || !TARGET_ID_PATTERN.test(target.id)) {
      throw new TypeError("Every backup target requires a valid unique ID.");
    }
    if (seen.has(target.id)) throw new TypeError("Duplicate backup target ID: " + target.id);
    seen.add(target.id);
    if (!target.adapter?.database || typeof target.adapter.database.prepare !== "function") {
      throw new TypeError("Backup target " + target.id + " requires a connected SQLite database.");
    }
    if (typeof target.sourcePath !== "string" || !target.sourcePath.trim()) {
      throw new TypeError("Backup target " + target.id + " requires a source path.");
    }

    const requiredTables = target.requiredTables ?? DEFAULT_REQUIRED_TABLES[target.id] ?? [];
    targetDefinitions.set(target.id, Object.freeze({ id: target.id, requiredTables: Object.freeze([...requiredTables]) }));
    const runtime = createDatabaseBackupRuntime({
      adapter: target.adapter,
      sourcePath: target.sourcePath,
      backupService: target.backupService,
      objectStorage: options.objectStorage,
      targetId: target.id,
      afterBackup: target.afterBackup,
      requiredTables,
      backupDirectory: join(options.backupDirectory, target.id),
      environment,
      ...(options.timerApi ? { timerApi: options.timerApi } : {}),
      ...(options.clock ? { clock: options.clock } : {})
    });
    runtimes.set(target.id, runtime);
  }

  let closed = false;
  let running = false;
  let timer = null;
  let latestBackupSet = null;
  let lastBackupSetError = null;
  const idleWaiters = [];

  async function waitForIdle() {
    if (!running) return;
    await new Promise(resolveIdle => idleWaiters.push(resolveIdle));
  }

  async function runOnce() {
    if (closed) throw new Error("Backup suite is closed.");
    if (running) return { success: false, skipped: true, reason: "A backup set is already running." };
    running = true;
    const startedAt = new Date().toISOString();
    try {
      const results = {};
      const errors = {};
      for (const [id, runtime] of runtimes) {
        try { results[id] = await runtime.runOnce(); }
        catch (error) { errors[id] = error instanceof Error ? error.message : "Backup failed."; }
      }
      let backupSet = null;
      let postgresFileStorageSnapshot = null;
      if (Object.keys(errors).length === 0 && postgresFileStorageBackupService) {
        try {
          const snapshot = await postgresFileStorageBackupService.createSnapshot();
          validatePostgresPlatformSnapshot(snapshot);
          const uploaded = await postgresFileStorageBackupService.uploadSnapshot({ snapshot });
          if (uploaded?.success !== true || uploaded.verified !== true ||
              uploaded.encrypted !== true || typeof uploaded.key !== "string" ||
              uploaded.plaintextSha256 !== snapshot.sha256 ||
              uploaded.plaintextSizeBytes !== snapshot.sizeBytes ||
              typeof uploaded.sha256 !== "string" || uploaded.sizeBytes < 1) {
            throw new Error("PostgreSQL file storage snapshot is not encrypted and remotely verified.");
          }
          const retrieved = await options.objectStorage.getObject({ key: uploaded.key });
          const retrievedBytes = Buffer.from(retrieved.body);
          const retrievedSha256 = digest(retrievedBytes);
          if (retrievedSha256 !== uploaded.sha256 || retrieved.sha256 !== retrievedSha256 ||
              retrievedBytes.length !== uploaded.sizeBytes) {
            throw new Error("Encrypted PostgreSQL snapshot read-after-write verification failed.");
          }
          postgresFileStorageSnapshot = Object.freeze({
            snapshotId: snapshot.snapshotId, sourceSchema: snapshot.sourceSchema,
            createdAt: snapshot.createdAt, key: uploaded.key, sha256: uploaded.sha256,
            sizeBytes: uploaded.sizeBytes, plaintextSha256: snapshot.sha256,
            plaintextSizeBytes: snapshot.sizeBytes, encrypted: true, verified: true
          });
        } catch (error) {
          errors["postgres-file-storage"] = error instanceof Error ? error.message : "PostgreSQL file storage backup failed.";
        }
      }
      if (Object.keys(errors).length === 0) {
        try {
          backupSet = await publishBackupSet({
            results, runtimes, targetDefinitions, objectStorage: options.objectStorage,
            startedAt, postgresFileStorageSnapshot
          });
          latestBackupSet = backupSet;
          lastBackupSetError = null;
          if (backupSet?.verified === true &&
              typeof options.afterSuccessfulRun === "function") {
            await options.afterSuccessfulRun({ backupSet, results });
          }
        } catch (error) {
          lastBackupSetError = error instanceof Error ? error.message : "Backup-set publication failed.";
          errors["backup-set"] = lastBackupSetError;
        }
      } else {
        latestBackupSet = null;
        lastBackupSetError = "One or more registered database backups failed.";
      }
      return { success: Object.keys(errors).length === 0, results, errors, backupSet };
    } finally {
      running = false;
      for (const resolveIdle of idleWaiters.splice(0)) resolveIdle();
    }
  }

  return Object.freeze({
    start() {
      if (closed) throw new Error("Backup suite is closed.");
      if (timer !== null) return false;
      const firstRuntime = runtimes.values().next().value;
      if (!firstRuntime?.policy.enabled) return false;
      timer = timerApi.setInterval(() => {
        runOnce().catch(error => {
          lastBackupSetError = error instanceof Error ? error.message : "Scheduled backup failed.";
        });
      }, firstRuntime.policy.intervalMs);
      runOnce().catch(error => {
        lastBackupSetError = error instanceof Error ? error.message : "Initial backup failed.";
      });
      return true;
    },

    runOnce,

    async close() {
      if (closed) return;
      closed = true;
      if (timer !== null) {
        timerApi.clearInterval(timer);
        timer = null;
      }
      await waitForIdle();
      const outcomes = await Promise.allSettled([...runtimes.values()].map(runtime => runtime.close()));
      const failures = outcomes.filter(result => result.status === "rejected");
      if (failures.length > 0) throw new AggregateError(failures.map(result => result.reason), "One or more backup runtimes failed to close.");
    },

    getStatus() {
      const targets = {};
      let enabledCount = 0;
      let runningCount = 0;
      let remoteRetentionEnabledCount = 0;
      let remoteRetentionAvailableCount = 0;
      let remoteRetentionErrorCount = 0;
      for (const [id, runtime] of runtimes) {
        const status = runtime.getStatus();
        targets[id] = {
          ...status,
          scheduled: timer !== null,
          stopped: timer === null
        };
        if (status.enabled) enabledCount++;
        if (status.running) runningCount++;
        if (status.remoteRetentionEnabled) remoteRetentionEnabledCount++;
        if (status.remoteRetentionAvailable) remoteRetentionAvailableCount++;
        if (status.lastRemoteRetentionError) remoteRetentionErrorCount++;
      }
      const remote = Boolean(options.objectStorage);
      const everyDatabaseVerified = remote && [...runtimes.values()].every(runtime => runtime.getStatus().remoteStorageVerified);
      return {
        enabled: enabledCount === runtimes.size,
        targetCount: runtimes.size,
        enabledCount,
        scheduledCount: timer !== null ? runtimes.size : 0,
        runningCount: runningCount || (running ? 1 : 0),
        scheduled: timer !== null,
        running,
        scope: "registered_sqlite_databases",
        consistency: "sequential-coordinated-not-atomic",
        fileContentsIncluded: targets["file-metadata"]?.fileContentsIncluded === true,
        fileSnapshot: targets["file-metadata"]?.fileSnapshot ?? null,
        persistentStorageConfigured: remote,
        remoteStorageConfigured: remote,
        remoteWriteVerified: remote && [...runtimes.values()].every(runtime => runtime.getStatus().remoteWriteVerified),
        remoteReadVerified: everyDatabaseVerified,
        remoteStorageVerified: everyDatabaseVerified && latestBackupSet?.verified === true,
        remoteStorageProvider: remote ? "tigris" : "local",
        latestBackupSet,
        postgresFileStorageSnapshot: latestBackupSet?.postgresFileStorageSnapshot ?? null,
        lastBackupSetError,
        remoteRetentionEnabled: remoteRetentionEnabledCount > 0,
        remoteRetentionEnabledCount,
        remoteRetentionAvailable: remoteRetentionAvailableCount > 0,
        remoteRetentionAvailableCount,
        remoteRetentionErrorCount,
        targets
      };
    }
  });
}
