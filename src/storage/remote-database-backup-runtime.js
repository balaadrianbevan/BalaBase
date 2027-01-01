/*
 * BALABASE REMOTE DATABASE BACKUP RUNTIME
 * Composes the real SQLite backup, manifest, retention and S3-compatible
 * publishing services. Cloud access is opt-in and fails closed when required
 * configuration is incomplete.
 * FOR THE GLORY OF YAHUAH
 */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { S3CompatibleObjectStorageAdapter } from "./s3-compatible-object-storage-adapter.js";
import { DatabaseBackupService } from "./database-backup-service.js";
import { DatabaseBackupManifest } from "./database-backup-manifest.js";
import { DatabaseBackupPolicy } from "./database-backup-policy.js";
import { DatabaseBackupRetentionManager } from "./database-backup-retention-manager.js";
import { DatabaseBackupScheduler } from "./database-backup-scheduler.js";
import { RemoteDatabaseBackupService } from "./remote-database-backup-service.js";
import { DatabaseBackupHealthMonitor } from "./database-backup-health-monitor.js";
import { verifySQLiteBackup } from "./database-backup-integrity.js";

const TRUE = "true";
function requiredString(env, name) {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} is required when remote database backups are enabled.`);
  }
  return value.trim();
}

export async function createRemoteDatabaseBackupRuntime(options = {}) {
  const env = options.env ?? process.env;
  if (options.afterBackup !== undefined && typeof options.afterBackup !== "function") throw new TypeError("afterBackup must be a function.");
  if (options.afterRetention !== undefined && typeof options.afterRetention !== "function") throw new TypeError("afterRetention must be a function.");
  if (options.inspectAdditionalHealth !== undefined && typeof options.inspectAdditionalHealth !== "function") throw new TypeError("inspectAdditionalHealth must be a function.");
  const databasePath = options.databasePath;
  const adapter = options.adapter;
  const backupDirectory = resolve(options.backupDirectory ?? env.BALABASE_BACKUP_DIRECTORY ?? "./data/backups");
  const manifestPath = resolve(options.manifestPath ?? env.BALABASE_BACKUP_MANIFEST_PATH ?? "./data/backup-manifest.json");
  const enabled = options.enabled ?? env.BALABASE_DATABASE_BACKUP_ENABLED === TRUE;
  const providerName = String(env.BALABASE_BACKUP_STORAGE_PROVIDER ?? "").trim().toLowerCase();
  const remoteRequired = options.remoteRequired ?? (providerName !== "" && providerName !== "local");
  if (typeof enabled !== "boolean") throw new TypeError("Backup enabled setting must be boolean.");
  if (enabled && (!adapter?.database || typeof adapter.database.prepare !== "function")) {
    throw new TypeError("An active SQLite storage adapter is required for database backups.");
  }
  if (enabled && (typeof databasePath !== "string" || !databasePath.trim() || databasePath === ":memory:")) {
    throw new TypeError("A persistent SQLite database path is required for scheduled backups.");
  }

  let objectStorage = options.objectStorage ?? null;
  let s3Client = null;
  if (remoteRequired && !objectStorage) {
    if (providerName !== "s3" && providerName !== "s3-compatible" && providerName !== "tigris" && providerName !== "r2") {
      throw new Error("BALABASE_BACKUP_STORAGE_PROVIDER must be s3, s3-compatible, tigris, or r2.");
    }
    const bucket = requiredString(env, "BALABASE_TIGRIS_BUCKET");
    const endpoint = requiredString(env, "BALABASE_TIGRIS_ENDPOINT");
    const region = String(env.BALABASE_TIGRIS_REGION ?? "auto").trim();
    const accessKeyId = requiredString(env, "BALABASE_TIGRIS_ACCESS_KEY_ID");
    const secretAccessKey = requiredString(env, "BALABASE_TIGRIS_SECRET_ACCESS_KEY");
    s3Client = new S3Client({
      region: region || "auto",
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
      maxAttempts: 3
    });
    objectStorage = new S3CompatibleObjectStorageAdapter({
      client: s3Client,
      commands: {
        PutObjectCommand: (await import("@aws-sdk/client-s3")).PutObjectCommand,
        GetObjectCommand: (await import("@aws-sdk/client-s3")).GetObjectCommand,
        HeadObjectCommand: (await import("@aws-sdk/client-s3")).HeadObjectCommand,
        DeleteObjectCommand: (await import("@aws-sdk/client-s3")).DeleteObjectCommand,
        ListObjectsV2Command
      },
      bucket,
      prefix: env.BALABASE_TIGRIS_PREFIX ?? ""
    });
  }
  if (remoteRequired && !objectStorage) throw new Error("Remote backup storage is required but unavailable.");

  const policy = new DatabaseBackupPolicy({
    enabled,
    remoteRequired,
    backupDirectory,
    intervalMs: Number(env.BALABASE_DATABASE_BACKUP_INTERVAL_MS ?? 86400000),
    keepLast: Number(env.BALABASE_DATABASE_BACKUP_KEEP_LAST ?? 10),
    maxAgeDays: Number(env.BALABASE_DATABASE_BACKUP_MAX_AGE_DAYS ?? 30),
    rate: Number(env.BALABASE_DATABASE_BACKUP_RATE ?? 100)
  });
  if (remoteRequired && (!objectStorage.capabilities?.conditionalCreate || !objectStorage.capabilities?.sha256Checksums)) {
    throw new Error("Configured remote storage does not provide conditional create and SHA-256 checksum guarantees.");
  }

  const manifest = new DatabaseBackupManifest({ manifestPath });
  const retentionManager = new DatabaseBackupRetentionManager({
    manifest,
    backupDirectory,
    remoteStorage: objectStorage
  });
  const encryptionKey = env.BALABASE_BACKUP_ENCRYPTION_KEY ?? null;
  const encryptionKeyId = encryptionKey === null ? null : (env.BALABASE_BACKUP_ENCRYPTION_KEY_ID ?? "v1");
  if (encryptionKey !== null && typeof encryptionKeyId !== "string") {
    throw new Error("BALABASE_BACKUP_ENCRYPTION_KEY_ID must be a string when backup encryption is enabled.");
  }
  const remotePublisher = remoteRequired
    ? new RemoteDatabaseBackupService({
        objectStorage,
        keyPrefix: options.backupKeyPrefix,
        encryptionKey,
        encryptionKeyId
      })
    : null;
  // Health freshness follows the configured schedule. A fixed 48-hour
  // minimum can hide missed short-interval backups and falsely report readiness.
  const healthMaxAgeMs = Math.min(
    Number.MAX_SAFE_INTEGER,
    policy.intervalMs * 2
  );
  const backupHealthMonitor = new DatabaseBackupHealthMonitor({
    manifest,
    maxAgeMs: healthMaxAgeMs,
    verifyBackup: (backupPath, entry) => verifySQLiteBackup(backupPath, {
      requiredTables: entry?.requiredTables ?? options.requiredTables
    }),
    verifyRemoteBackup: remotePublisher
      ? receipt => remotePublisher.verifyRemoteBackup(receipt)
      : null,
    remoteRequired
  });
  const scheduler = enabled
    ? new DatabaseBackupScheduler({
        backupService: new DatabaseBackupService(),
        manifest,
        policy,
        getAdapter: async () => adapter,
        getSourcePath: async () => databasePath,
        requiredTables: options.requiredTables,
        remotePublisher,
        objectStorage,
        afterBackup: options.afterBackup,
        afterRetention: options.afterRetention,
        retentionManager,
        runOnStart: options.runOnStart ?? true,
        onError: error => console.error("BalaBase database backup failed:", error?.message ?? "unknown error")
      })
    : null;

  if (enabled) {
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    await mkdir(dirname(manifestPath), { recursive: true, mode: 0o700 });
    scheduler.start();
  }
  let closed = false;
  return Object.freeze({
    policy,
    manifest,
    scheduler,
    objectStorage,
    async inspectBackupHealth() {
      if (closed) {
        return { status: "critical", reason: "closed", backupCount: 0, verifiedCount: 0, failedCount: 0 };
      }
      if (!enabled) {
        return { status: "disabled", reason: "disabled", backupCount: 0, verifiedCount: 0, failedCount: 0 };
      }
      const health = await backupHealthMonitor.inspect();
      if (!options.inspectAdditionalHealth) return health;
      let additional;
      try {
        additional = await options.inspectAdditionalHealth({
          objectStorage,
          remoteRequired,
          backupDirectory,
          manifest
        });
      } catch {
        additional = { status: "critical", reason: "additional-backup-health-check-failed" };
      }
      return {
        ...health,
        status: health.status === "healthy" && additional?.status === "healthy"
          ? "healthy"
          : "critical",
        additional
      };
    },
    async checkConnection() {
      if (closed) return { connected: false, reason: "closed" };
      if (!enabled) return { connected: false, reason: "disabled" };
      if (!remoteRequired) return { connected: true, remote: false, local: true };
      try {
        if (typeof objectStorage.checkConnection !== "function") {
          return { connected: false, remote: true, local: true, reason: "provider-health-check-unavailable" };
        }
        const result = await objectStorage.checkConnection();
        return {
          connected: result?.connected === true,
          remote: true,
          local: true,
          ...(result?.connected === true ? {} : { reason: "remote-provider-unavailable" })
        };
      } catch {
        return { connected: false, remote: true, local: true, reason: "remote-provider-unavailable" };
      }
    },
    async close() {
      if (closed) return false;
      closed = true;
      scheduler?.stop();
      await scheduler?.waitForIdle().catch(() => false);
      if (s3Client) await s3Client.destroy();
      return true;
    },
    getStatus() {
      return {
        enabled,
        remoteRequired,
        provider: remoteRequired ? providerName || "injected" : "local",
        remoteEncryptionEnabled: remotePublisher?.encryptionKey !== null && remotePublisher !== null,
        remoteEncryptionKeyId: remotePublisher?.encryptionKeyId ?? null,
        healthMaxAgeMs,
        additionalBackupHealthEnabled: typeof options.inspectAdditionalHealth === "function",
        scheduler: scheduler?.getStatus() ?? null
      };
    }
  });
}
