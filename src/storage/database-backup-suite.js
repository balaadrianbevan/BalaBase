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
import { measurePlatformCommittedWriteRpo } from "./recovery-slo.js";

const TARGET_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const DEFAULT_REQUIRED_TABLES = Object.freeze({
  core: ["database_collections", "database_records"],
  users: ["users"],
  sessions: ["sessions"],
  projects: ["projects", "project_members"],
  "file-metadata": [
    "stored_files",
    "project_file_quotas",
    "project_file_usage",
    "owner_file_quotas",
    "file_upload_reservations",
    "file_storage_operations",
    "file_object_cleanup_outbox"
  ],
  "migration-audit": ["database_shard_migration_recovery_audit"]
});
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function readLiveWatermark(adapter, targetId, backupSequence) {
  const database = adapter?.database;
  if (!database || typeof database.prepare !== "function") {
    throw new Error("The live database adapter is unavailable for " + targetId + ".");
  }

  const tableExists = name => database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
  ).get(name);

  if (!tableExists("balabase_recovery_watermark")) {
    throw new Error("The live database is missing its committed-write watermark: " + targetId + ".");
  }
  if (!tableExists("balabase_recovery_write_history_state") ||
      !tableExists("balabase_recovery_write_events")) {
    throw new Error("The live database is missing committed-write event history: " + targetId + ".");
  }

  const row = database.prepare(
    "SELECT committed_sequence, last_transaction_id, committed_at FROM balabase_recovery_watermark WHERE singleton_id = 1"
  ).get();
  const sequence = Number(row?.committed_sequence);
  if (!row || !Number.isSafeInteger(sequence) || sequence < 0 ||
      (sequence === 0 && (row.last_transaction_id !== null || row.committed_at !== null)) ||
      (sequence > 0 && (!row.last_transaction_id || !row.committed_at ||
        !Number.isFinite(Date.parse(row.committed_at))))) {
    throw new Error("The live committed-write watermark is invalid: " + targetId + ".");
  }

  if (!Number.isSafeInteger(backupSequence) || backupSequence < 0 ||
      backupSequence > sequence) {
    throw new Error("The backup watermark sequence is invalid for " + targetId + ".");
  }

  const historyState = database.prepare(`
    SELECT complete_from_sequence, history_version
    FROM balabase_recovery_write_history_state
    WHERE singleton_id = 1
  `).get();
  const completeFrom = Number(historyState?.complete_from_sequence);
  if (!historyState || !Number.isSafeInteger(completeFrom) ||
      completeFrom < 0 || completeFrom > sequence ||
      historyState.history_version !== 1) {
    throw new Error("Live committed-write history does not cover the backup sequence: " + targetId + ".");
  }

  if (sequence > completeFrom) {
    const lastEvent = database.prepare(`
      SELECT transaction_id, committed_at
      FROM balabase_recovery_write_events
      WHERE committed_sequence = ?
    `).get(sequence);
    if (!lastEvent ||
        lastEvent.transaction_id !== row.last_transaction_id ||
        lastEvent.committed_at !== row.committed_at) {
      throw new Error("Live watermark does not match its latest committed-write event: " + targetId + ".");
    }
  }

  const expectedEventCount = sequence - backupSequence;
  const coverage = database.prepare(`
    SELECT COUNT(*) AS event_count,
           MIN(committed_sequence) AS first_sequence,
           MAX(committed_sequence) AS last_sequence
    FROM balabase_recovery_write_events
    WHERE committed_sequence > ?
  `).get(backupSequence);
  const eventCount = Number(coverage.event_count);
  const eventHistoryComplete =
    backupSequence >= completeFrom &&
    eventCount === expectedEventCount &&
    (expectedEventCount === 0 ||
      (Number(coverage.first_sequence) === backupSequence + 1 &&
       Number(coverage.last_sequence) === sequence));

  let firstWrite = null;
  if (eventHistoryComplete && expectedEventCount > 0) {
    const first = database.prepare(`
      SELECT committed_sequence, transaction_id, committed_at
      FROM balabase_recovery_write_events
      WHERE committed_sequence = ?
    `).get(backupSequence + 1);
    if (!first || typeof first.transaction_id !== "string" ||
        !first.transaction_id.trim() ||
        !Number.isFinite(Date.parse(first.committed_at))) {
      throw new Error("The first unbacked committed-write event is invalid: " + targetId + ".");
    }
    firstWrite = {
      sequence: Number(first.committed_sequence),
      transactionId: first.transaction_id,
      committedAt: first.committed_at
    };
  }

  return {
    sequence,
    lastTransactionId: row.last_transaction_id ?? null,
    committedAt: row.committed_at ?? null,
    historyVersion: historyState.history_version,
    historyCompleteFromSequence: completeFrom,
    eventCount,
    firstUnbackedWrite: {
      complete: eventHistoryComplete,
      firstWrite
    }
  };
}

function readStableLiveWatermarks(targetDefinitions, targetIds, backupWatermarks) {
  const readAll = () => Object.fromEntries(targetIds.map(targetId => {
    const definition = targetDefinitions.get(targetId);
    const backup = backupWatermarks[targetId];
    if (!definition || !backup) {
      throw new Error("A required live or backup target is not registered: " + targetId + ".");
    }
    return [targetId, readLiveWatermark(definition.adapter, targetId, backup.sequence)];
  }));

  let previous = readAll();
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = readAll();
    const stable = targetIds.every(targetId => {
      const left = previous[targetId];
      const right = current[targetId];
      return left.sequence === right.sequence &&
        left.lastTransactionId === right.lastTransactionId &&
        left.historyCompleteFromSequence === right.historyCompleteFromSequence &&
        left.eventCount === right.eventCount &&
        left.firstUnbackedWrite?.complete === right.firstUnbackedWrite?.complete &&
        left.firstUnbackedWrite?.firstWrite?.sequence === right.firstUnbackedWrite?.firstWrite?.sequence &&
        left.firstUnbackedWrite?.firstWrite?.transactionId === right.firstUnbackedWrite?.firstWrite?.transactionId &&
        left.firstUnbackedWrite?.firstWrite?.committedAt === right.firstUnbackedWrite?.firstWrite?.committedAt;
    });
    if (stable) return current;
    previous = current;
  }

  throw new Error("Live platform writes continued during the watermark snapshot; RPO is not measurable yet.");
}

async function publishBackupSet({
  results, runtimes, targetDefinitions, objectStorage, startedAt,
  requiredPlatformTargetIds, postgresFileStorageSnapshot = null,
  postgresFileStorageRpoEvidence = null
}) {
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

  let committedWriteRpo = null;
  if (requiredPlatformTargetIds.length > 0 || postgresFileStorageSnapshot) {
    const backupWatermarks = {};
    for (const targetId of requiredPlatformTargetIds) {
      const target = targets.find(item => item.targetId === targetId);
      if (!target?.recoveryWatermark || target.recoveryWatermark.version !== 1) {
        throw new Error("A required platform backup is missing its committed-write watermark: " + targetId + ".");
      }
      const definition = targetDefinitions.get(targetId);
      if (!definition) {
        throw new Error("A required platform backup target is not registered: " + targetId + ".");
      }
      backupWatermarks[targetId] = {
        sequence: target.recoveryWatermark.sequence,
        committedAt: target.recoveryWatermark.committedAt,
        backupCreatedAt: target.createdAt,
        historyVersion: target.recoveryWatermark.historyVersion ?? 0,
        historyCompleteFromSequence: target.recoveryWatermark.historyCompleteFromSequence ?? null
      };
    }
    const liveWatermarks = requiredPlatformTargetIds.length > 0
      ? readStableLiveWatermarks(targetDefinitions, requiredPlatformTargetIds, backupWatermarks)
      : {};
    const rpoTargetIds = [...requiredPlatformTargetIds];
    if (postgresFileStorageSnapshot) {
      const backupWatermark = postgresFileStorageSnapshot.recoveryWatermark;
      const live = postgresFileStorageRpoEvidence;
      if (!backupWatermark || !live ||
          !Number.isSafeInteger(backupWatermark.sequence) ||
          !Number.isSafeInteger(live.liveSequence)) {
        throw new Error("PostgreSQL file storage RPO evidence is incomplete.");
      }
      backupWatermarks["postgres-file-storage"] = {
        ...backupWatermark,
        backupCreatedAt: postgresFileStorageSnapshot.createdAt
      };
      liveWatermarks["postgres-file-storage"] = {
        sequence: live.liveSequence,
        committedAt: live.firstWrite?.committedAt ?? backupWatermark.committedAt,
        historyVersion: 1,
        historyCompleteFromSequence: live.historyCompleteFromSequence,
        eventCount: live.eventCount,
        firstUnbackedWrite: {
          complete: live.complete,
          firstWrite: live.firstWrite
        }
      };
      rpoTargetIds.push("postgres-file-storage");
    }
    const backupSetCreatedAt = new Date().toISOString();
    committedWriteRpo = measurePlatformCommittedWriteRpo({
      backupTargets: backupWatermarks,
      liveTargets: liveWatermarks,
      backupSetCreatedAt,
      measuredAt: backupSetCreatedAt,
      targetMinutes: 15,
      requiredTargets: rpoTargetIds
    });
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
  const completedAt = committedWriteRpo
    ? committedWriteRpo.measuredAt
    : new Date().toISOString();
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
    ...(committedWriteRpo ? { committedWriteRpo } : {}),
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
    committedWriteRpo: manifest.committedWriteRpo ?? null,
    targets: manifest.targets,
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
  const requiredPlatformTargetIds = options.requiredPlatformTargetIds ?? [];
  if (!Array.isArray(requiredPlatformTargetIds) ||
      new Set(requiredPlatformTargetIds).size !== requiredPlatformTargetIds.length ||
      requiredPlatformTargetIds.some(id =>
        typeof id !== "string" || !TARGET_ID_PATTERN.test(id)
      )) {
    throw new TypeError("Required platform recovery targets must be a unique supported array.");
  }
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
    targetDefinitions.set(target.id, Object.freeze({
      id: target.id,
      adapter: target.adapter,
      requiredTables: Object.freeze([...requiredTables])
    }));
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

  for (const targetId of requiredPlatformTargetIds) {
    if (!targetDefinitions.has(targetId)) {
      throw new TypeError("Required platform recovery target is not registered: " + targetId + ".");
    }
  }

  let closed = false;
  let running = false;
  let timer = null;
  let latestBackupSet = null;
  let lastBackupSetError = null;
  const idleWaiters = [];

  function getCurrentCommittedWriteRpo() {
    if (!latestBackupSet?.verified || !Array.isArray(latestBackupSet.targets) ||
        requiredPlatformTargetIds.length === 0) {
      return Object.freeze({ measured: false, reason: "No verified platform-wide watermark backup set is available." });
    }
    try {
      const backupWatermarks = {};
      for (const targetId of requiredPlatformTargetIds) {
        const target = latestBackupSet.targets.find(item => item.targetId === targetId);
        const definition = targetDefinitions.get(targetId);
        if (!target?.recoveryWatermark || !definition) {
          throw new Error("Missing backup watermark or live database: " + targetId + ".");
        }
        backupWatermarks[targetId] = {
          sequence: target.recoveryWatermark.sequence,
          committedAt: target.recoveryWatermark.committedAt,
          historyVersion: target.recoveryWatermark.historyVersion,
          historyCompleteFromSequence: target.recoveryWatermark.historyCompleteFromSequence,
          backupCreatedAt: target.createdAt
        };
      }
      const liveWatermarks = readStableLiveWatermarks(
        targetDefinitions, requiredPlatformTargetIds, backupWatermarks
      );
      return measurePlatformCommittedWriteRpo({
        backupTargets: backupWatermarks,
        liveTargets: liveWatermarks,
        backupSetCreatedAt: latestBackupSet.createdAt,
        measuredAt: new Date().toISOString(),
        targetMinutes: 15,
        requiredTargets: requiredPlatformTargetIds
      });
    } catch (error) {
      return Object.freeze({
        measured: false,
        reason: error instanceof Error ? error.message : "Committed-write RPO measurement failed."
      });
    }
  }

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
      let postgresFileStorageRpoEvidence = null;
      if (Object.keys(errors).length === 0 && postgresFileStorageBackupService) {
        try {
          const snapshot = await postgresFileStorageBackupService.createSnapshot();
          if (snapshot?.success !== true || !snapshot.snapshot ||
              !Buffer.isBuffer(snapshot.bytes) || digest(snapshot.bytes) !== snapshot.sha256 ||
              snapshot.sizeBytes !== snapshot.bytes.length) {
            throw new Error("PostgreSQL file storage snapshot failed local integrity validation.");
          }
          const uploaded = await postgresFileStorageBackupService.uploadSnapshot({ snapshot });
          if (uploaded?.success !== true || uploaded.verified !== true ||
              typeof uploaded.key !== "string" || uploaded.sha256 !== snapshot.sha256 ||
              uploaded.sizeBytes !== snapshot.sizeBytes) {
            throw new Error("PostgreSQL file storage snapshot failed remote verification.");
          }
          const retrieved = await options.objectStorage.getObject({ key: uploaded.key });
          const retrievedBytes = Buffer.from(retrieved.body);
          const retrievedSha256 = digest(retrievedBytes);
          if (retrievedSha256 !== snapshot.sha256 || retrieved.sha256 !== retrievedSha256 ||
              retrievedBytes.length !== snapshot.sizeBytes) {
            throw new Error("PostgreSQL file storage snapshot read-after-write verification failed.");
          }
          postgresFileStorageRpoEvidence =
            await postgresFileStorageBackupService.readFirstCommittedWriteAfter(
              snapshot.recoveryWatermark.sequence
            );
          postgresFileStorageSnapshot = Object.freeze({
            snapshotId: snapshot.snapshotId, sourceSchema: snapshot.sourceSchema,
            createdAt: snapshot.createdAt, key: uploaded.key, sha256: snapshot.sha256,
            sizeBytes: snapshot.sizeBytes, verified: true,
            recoveryWatermark: snapshot.recoveryWatermark
          });
        } catch (error) {
          errors["postgres-file-storage"] = error instanceof Error ? error.message : "PostgreSQL file storage backup failed.";
        }
      }
      if (Object.keys(errors).length === 0) {
        try {
          backupSet = await publishBackupSet({
            results, runtimes, targetDefinitions, objectStorage: options.objectStorage,
            startedAt, requiredPlatformTargetIds, postgresFileStorageSnapshot,
            postgresFileStorageRpoEvidence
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
        committedWriteRpo: getCurrentCommittedWriteRpo(),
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
