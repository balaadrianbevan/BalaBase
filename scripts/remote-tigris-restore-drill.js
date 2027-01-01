/*
 * BALABASE ISOLATED TIGRIS REMOTE RESTORE DRILL
 * Read-only remote access; restores only into a temporary GitHub runner workspace.
 * No staging API calls, cutover, object writes, or remote deletes.
 * FOR THE GLORY OF YAHUAH
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { TigrisObjectStorage } from "../src/storage/tigris-object-storage.js";
import { TigrisRemoteRestoreService } from "../src/storage/tigris-remote-restore-service.js";
import { PostgresFileStorageBackupService } from "../src/storage/postgres-file-storage-backup.js";
import { decryptBackupArtifact } from "../src/storage/backup-artifact-encryption.js";

import { REQUIRED_RESTORE_TARGETS, selectLatestBackupSet } from "./remote-tigris-restore-drill-selection.js";
import { measureRecoverySlo } from "../src/storage/recovery-slo.js";
const required = (name) => {
  const value = process.env[name];
  if (typeof value !== "string" || !value.trim()) throw new Error("Missing required GitHub Actions secret: " + name);
  return value.trim();
};

const now = () => performance.now();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function reserveLocalPort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForHealthyServer(baseUrl, child, getOutput, getSpawnError) {
  const deadline = Date.now() + 30000;
  let lastError = "Server did not become healthy.";
  while (Date.now() < deadline) {
    if (getSpawnError()) {
      throw new Error("Restored BalaBase could not be spawned: " + getSpawnError().message + " " + getOutput());
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("Restored BalaBase exited before becoming healthy. " + getOutput());
    }
    try {
      const response = await fetch(baseUrl + "/health", { signal: AbortSignal.timeout(3000) });
      const body = await response.json();
      if (response.status === 200 && body.success === true && body.status === "operational") {
        return body;
      }
      lastError = "Health returned HTTP " + response.status + ".";
    } catch (error) {
      lastError = error.message;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Restored BalaBase did not become healthy: " + lastError + " " + getOutput());
}

async function startRestoredService({ databaseDirectory, fileDirectory, root }) {
  const port = await reserveLocalPort();
  const baseUrl = "http://127.0.0.1:" + port;
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/TIGRIS|S3_|AWS_ACCESS_KEY|AWS_SECRET_ACCESS_KEY|BACKUP_STORAGE_PROVIDER/i.test(key)) delete env[key];
  }
  Object.assign(env, {
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: String(port),
    BALABASE_ALLOWED_ORIGIN: "https://restore-drill.invalid",
    BALABASE_DATABASE_PATH: join(databaseDirectory, "core.sqlite"),
    BALABASE_USERS_DATABASE_PATH: join(databaseDirectory, "users.sqlite"),
    BALABASE_SESSIONS_DATABASE_PATH: join(databaseDirectory, "sessions.sqlite"),
    BALABASE_PROJECTS_PATH: join(databaseDirectory, "projects.sqlite"),
    BALABASE_FILES_DATABASE_PATH: join(databaseDirectory, "file-metadata.sqlite"),
    BALABASE_FILES_STORAGE_PATH: fileDirectory,
    BALABASE_FILE_QUOTAS_DATABASE_PATH: join(databaseDirectory, "file-quotas.sqlite"),
    BALABASE_MIGRATION_RECOVERY_AUDIT_PATH: join(databaseDirectory, "migration-audit.sqlite"),
    BALABASE_BACKUP_DIRECTORY: join(root, "runtime-backups"),
    BALABASE_REMOTE_RESTORE_ENABLED: "false",
    BALABASE_PLATFORM_RESTORE_ENABLED: "false",
    BALABASE_BACKUP_FILE_SMOKE_FIXTURE: "false"
  });
  const child = spawn(process.execPath, ["src/api/server.js"], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  let spawnError = null;
  const append = chunk => {
    output = (output + chunk.toString()).slice(-12000);
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  child.on("error", error => { spawnError = error; append(error.message); });
  const getOutput = () => output;
  try {
    const health = await waitForHealthyServer(baseUrl, child, getOutput, () => spawnError);
    const boundary = await fetch(baseUrl + "/api/auth/me", {
      headers: { Origin: "https://restore-drill.invalid" },
      signal: AbortSignal.timeout(5000)
    });
    if (boundary.status !== 401) {
      throw new Error("Restored service authentication boundary returned HTTP " + boundary.status + ".");
    }
    return { child, baseUrl, health, getOutput };
  } catch (error) {
    child.kill("SIGTERM");
    throw error;
  }
}

async function stopRestoredService(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      reject(new Error("Restored service did not shut down within 15 seconds."));
    }, 15000);
    const onExit = () => {
      clearTimeout(timer);
      resolve();
    };
    child.once("exit", onExit);
  });
}

async function main() {
  const accessKeyId = required("BALABASE_RESTORE_TIGRIS_ACCESS_KEY_ID");
  const secretAccessKey = required("BALABASE_RESTORE_TIGRIS_SECRET_ACCESS_KEY");
  const storage = new TigrisObjectStorage({
    endpoint: "https://t3.storage.dev",
    region: "auto",
    bucket: "balabase-phase1-backups",
    accessKeyId,
    secretAccessKey,
    maxAttempts: 3,
    maxListPages: 20
  });
  const restore = new TigrisRemoteRestoreService({ objectStorage: storage });
  const startedAt = new Date();
  const startedClock = now();
  const listings = await storage.listAllObjects({ prefix: "backup-sets/", maxObjects: 5000 });
  const selected = await selectLatestBackupSet({
    listings,
    getObject: options => storage.getObject(options)
  });
  const { manifest, byTarget, coreRecoveryWatermark, trueCommittedWriteRpoEvidenceAvailable } = selected;
  const metadata = byTarget.get("file-metadata");
  const postgresSnapshotEntry = manifest.postgresFileStorageSnapshot ?? null;
  const snapshot = manifest.fileSnapshot;

  const root = mkdtempSync(join(tmpdir(), "balabase-real-tigris-restore-"));
  const databaseDirectory = join(root, "databases");
  const fileParent = join(root, "file-output");
  mkdirSync(databaseDirectory, { mode: 0o700 });
  mkdirSync(fileParent, { mode: 0o700 });
  const databaseResults = {};
  let fileResult;
  try {
    for (const [id, requiredTables] of Object.entries(REQUIRED_RESTORE_TARGETS)) {
      const entry = byTarget.get(id);
      const result = await restore.restoreDatabase({
        key: entry.key,
        expectedSha256: entry.sha256,
        destinationPath: join(databaseDirectory, id + ".sqlite"),
        requiredTables
      });
      if (!result.success || !result.isolated || result.integrityCheck !== true ||
          result.requiredTablesPresent !== true || result.foreignKeyErrors !== 0) {
        throw new Error("Restored database verification failed for " + id + ".");
      }
      databaseResults[id] = {
        key: entry.key,
        sha256: result.sha256,
        sizeBytes: result.sizeBytes,
        integrityCheck: result.integrityCheck,
        requiredTablesPresent: result.requiredTablesPresent,
        foreignKeyErrors: result.foreignKeyErrors
      };
    }
    fileResult = await restore.restoreFileSnapshot({
      snapshotId: snapshot.snapshotId,
      databaseBackupKey: metadata.key,
      databaseBackupSha256: metadata.sha256,
      expectedManifestSha256: snapshot.manifestSha256,
      destinationPath: join(fileParent, "files")
    });
    if (!fileResult.success || !fileResult.verified || !fileResult.isolated ||
        fileResult.databaseBackupKey !== metadata.key ||
        fileResult.databaseBackupSha256 !== metadata.sha256 ||
        fileResult.fileCount !== snapshot.fileCount ||
        fileResult.totalBytes !== snapshot.totalBytes) {
      throw new Error("Paired file snapshot restore verification failed.");
    }

    let postgresFileStorageResult = null;
    if (postgresSnapshotEntry !== null) {
      const postgresBackupEncryptionKey = required("BALABASE_POSTGRES_BACKUP_ENCRYPTION_KEY");
      if (postgresSnapshotEntry.verified !== true || postgresSnapshotEntry.encrypted !== true ||
          typeof postgresSnapshotEntry.key !== "string" || typeof postgresSnapshotEntry.sourceSchema !== "string" ||
          typeof postgresSnapshotEntry.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(postgresSnapshotEntry.sha256) ||
          typeof postgresSnapshotEntry.plaintextSha256 !== "string" ||
          !/^[a-f0-9]{64}$/i.test(postgresSnapshotEntry.plaintextSha256) ||
          !Number.isSafeInteger(postgresSnapshotEntry.sizeBytes) || postgresSnapshotEntry.sizeBytes < 1 ||
          !Number.isSafeInteger(postgresSnapshotEntry.plaintextSizeBytes) || postgresSnapshotEntry.plaintextSizeBytes < 1) {
        throw new Error("Encrypted PostgreSQL file storage snapshot reference is invalid.");
      }
      const remoteSnapshot = await storage.getObject({ key: postgresSnapshotEntry.key });
      const encryptedBytes = Buffer.from(remoteSnapshot.body);
      const encryptedSha256 = digest(encryptedBytes);
      if (encryptedSha256 !== postgresSnapshotEntry.sha256 || remoteSnapshot.sha256 !== encryptedSha256 ||
          encryptedBytes.length !== postgresSnapshotEntry.sizeBytes) {
        throw new Error("Encrypted PostgreSQL file storage snapshot failed remote integrity verification.");
      }
      // Legacy plaintext artifacts are rejected: only the authenticated v1 envelope is accepted.
      const snapshotBytes = decryptBackupArtifact(encryptedBytes, postgresBackupEncryptionKey);
      const snapshotSha256 = digest(snapshotBytes);
      if (snapshotSha256 !== postgresSnapshotEntry.plaintextSha256 ||
          snapshotBytes.length !== postgresSnapshotEntry.plaintextSizeBytes) {
        throw new Error("Decrypted PostgreSQL file storage snapshot failed plaintext integrity verification.");
      }
      const postgresSnapshot = JSON.parse(snapshotBytes.toString("utf8"));
      const pool = new Pool({ connectionString: required("BALABASE_RESTORE_TEST_POSTGRES_URL"), max: 2, connectionTimeoutMillis: 10000 });
      const targetSchemaName = "restore_" + randomUUID().replace(/-/g, "").slice(0, 24);
      try {
        const service = new PostgresFileStorageBackupService({ pool, schemaName: postgresSnapshotEntry.sourceSchema });
        const restored = await service.restoreSnapshot({ snapshot: postgresSnapshot, expectedSha256: postgresSnapshotEntry.plaintextSha256, targetSchemaName });
        if (restored?.success !== true || restored.targetSchema !== targetSchemaName ||
            restored.snapshotId !== postgresSnapshotEntry.snapshotId || restored.sha256 !== postgresSnapshotEntry.plaintextSha256) {
          throw new Error("Isolated PostgreSQL file storage restore verification failed.");
        }
        postgresFileStorageResult = { verified: true, snapshotId: restored.snapshotId,
          sourceSchema: restored.sourceSchema, targetSchema: restored.targetSchema,
          committedWriteWatermark: restored.committedWriteWatermark,
          restoredTables: restored.restoredTables };
      } finally {
        await pool.query('DROP SCHEMA IF EXISTS "' + targetSchemaName + '" CASCADE').catch(() => {});
        await pool.end();
      }
    }

    const restoredServiceStartedAt = now();
    let firstRuntime;
    try {
      firstRuntime = await startRestoredService({
        databaseDirectory,
        fileDirectory: join(fileParent, "files"),
        root
      });
    } catch (error) {
      throw new Error("Restored service startup verification failed: " + error.message);
    }
    const firstHealth = firstRuntime.health;
    const firstStartupSeconds = Number(((now() - restoredServiceStartedAt) / 1000).toFixed(3));
    const recoveryCompletedAt = new Date();
    const recoverySlo = measureRecoverySlo({ backupCreatedAt: manifest.createdAt, drillStartedAt: startedAt, serviceHealthyAt: recoveryCompletedAt, rpoTargetMinutes: 15, rtoTargetMinutes: 60 });
    await stopRestoredService(firstRuntime.child);

    const restartStartedAt = now();
    const secondRuntime = await startRestoredService({
      databaseDirectory,
      fileDirectory: join(fileParent, "files"),
      root
    });
    const restartSeconds = Number(((now() - restartStartedAt) / 1000).toFixed(3));
    const secondHealth = secondRuntime.health;
    await stopRestoredService(secondRuntime.child);

    const completedAt = new Date();
    const report = {
      schemaVersion: 1,
      drill: "isolated-real-tigris-download-and-restore-verification",
      success: true,
      isolated: true,
      cutoverPerformed: false,
      liveStagingModified: false,
      remoteOperations: ["ListObjectsV2", "GetObject"],
      databaseTargets: Object.keys(REQUIRED_RESTORE_TARGETS),
      files: {
        verified: true
      },
      postgresFileStorage: postgresFileStorageResult ?? { snapshotPresent: false, restored: false },
      restoredService: {
        startedSuccessfully: true,
        healthStatus: "operational",
        restartHealthStatus: "operational",
        authenticationBoundaryStatus: 401,
        firstStartupSeconds,
        restartSeconds,
        remoteRestoreApiEnabled: false,
        platformRestoreApiEnabled: false
      },
      committedWriteWatermark: {
        present: trueCommittedWriteRpoEvidenceAvailable,
        sequence: coreRecoveryWatermark?.sequence ?? null,
        committedAt: coreRecoveryWatermark?.committedAt ?? null,
        trueRpoMeasured: false
      },
      postgresFileStoreCommitWatermark: {
        capturedAndRestored: Boolean(postgresFileStorageResult?.committedWriteWatermark),
        restored: postgresFileStorageResult?.committedWriteWatermark ?? null,
        trueRpoMeasured: false
      },
      measured: {
        recoverySlo,
        startedAt: startedAt.toISOString(),
        completedAt: completedAt.toISOString(),
        downloadAndVerificationSeconds: Number(((now() - startedClock) / 1000).toFixed(3))
      },
      limitations: [
        "Databases are backed up sequentially, not as one atomic cross-database snapshot.",
        "This drill verifies real remote downloads and isolated SQLite/file integrity only.",
        "The backup-set manifest checksum is not an independent signature or external trust root.",
        "Service startup and one restart were tested on an isolated ephemeral GitHub Actions runner, not durable hosting storage.",
        "Measured startup/restart durations are a controlled smoke-test measurement, not a production RTO commitment.",
        "The drill does not prove persistence across host replacement or authorize production cutover.",
        "The PostgreSQL file-store watermark is restored when its snapshot is present, but no live source-side watermark is captured for a true committed-write RPO comparison.",
        ...(trueCommittedWriteRpoEvidenceAvailable ? [] : ["This legacy backup set has no committed-write watermark; backup-age is only an RPO proxy and true committed-write RPO remains unmeasured."]),
        ...(postgresFileStorageResult ? [] : ["No PostgreSQL file-store snapshot was present in this backup set; the optional PostgreSQL restore path was not exercised."])
      ]
    };
    writeFileSync("balabase-remote-restore-drill-report.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => {
  process.stderr.write("Remote restore drill failed: " + (error instanceof Error ? error.message : "Unknown error") + "\n");
  process.exitCode = 1;
});
