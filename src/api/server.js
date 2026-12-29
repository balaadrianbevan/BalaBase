
/*
 * BALABASE HTTP SERVER
 * Module: Independent Backend, Project, File Storage
 * and Database Shard Migration APIs
 * Version: 2.1.0
 * Updated: 18 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22+
 *
 * SECURITY:
 * - Trusted session authentication.
 * - Project-scoped authorization.
 * - Deny-by-default migration access.
 * - Persistent migration audit logging.
 * - Migration services disabled unless explicitly configured.
 * - Original database remains the migration source.
 * - No automatic routing cutover.
 * - No source database deletion.
 */

import { createServer } from "node:http";
import { Pool } from "pg";
import { PostgresStorageAdapter } from "../storage/postgres-adapter.js";
import process from "node:process";
import { createHash } from "node:crypto";

import { createDatabaseBackupSuite } from "../storage/database-backup-suite.js";
import { DatabaseFileStorageBackupService } from "../storage/database-file-storage-backup-service.js";
import { TigrisObjectStorage } from "../storage/tigris-object-storage.js";
import { TigrisFileContentStorage } from "../storage/tigris-file-content-storage.js";

import {
  RestoreServerRuntimeFactory
} from "../storage/restore-server-bridge/restore-server-runtime-factory.js";

import {
  createRestoreServerRegistration
} from "../storage/restore-server-bridge/restore-server-registration.js";

import {
  BalaBaseRestoreRateLimit
} from "../security/restore-rate-limit.js";

import {
  PlatformRestoreServerRuntimeFactory
} from "../storage/restore-server-bridge/platform-restore-server-runtime-factory.js";

import {
  createPlatformRestoreServerRegistration
} from "../storage/restore-server-bridge/platform-restore-server-registration.js";

import {
  parsePlatformOperatorIds
} from "../security/platform-operator-authorization.js";


import {
  BalaBaseAuthenticationSystem
} from "../security/authentication-system.js";

import {
  BalaBaseAuthRateLimit
} from "../security/auth-rate-limit.js";

import {
  BalaBaseFileStorageRateLimit
} from "../security/file-storage-rate-limit.js";

import {
  createDatabaseStorageRuntime
} from "./database-storage-runtime.js";

import {
  BalaBaseFileStorage
} from "../storage/file-storage.js";

import {
  BalaBaseFileStorageQuota
} from "../storage/file-storage-quota.js";

import {
  PostgresFileMetadataStore,
  PostgresFileStorageQuota
} from "../storage/postgres-file-storage.js";
import { PostgresFileOperationWorker } from "../storage/postgres-file-operation-worker.js";
import { SQLiteFileObjectCleanupWorker } from "../storage/sqlite-file-object-cleanup-worker.js";

import {
  createQuotaEnforcedFileStorage
} from "../storage/file-storage-quota-integration.js";

import {
  DatabaseShardMigrationRecoveryAuditStore
} from "../storage/database-shard-migration-recovery-audit-store.js";

import {
  createDatabaseShardMigrationServices
} from "../storage/database-shard-migration-services.js";

import {
  createAuthenticationRoutes
} from "./auth-routes.js";

import {
  createDatabaseRoutes
} from "./database-routes.js";

import {
  createProjectRoutes
} from "./project-routes.js";

import {
  createFileStorageRoutes
} from "./file-storage-routes.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

// Expose only a validated commit identifier; never expose the environment.
const deploymentCommitSha =
  /^[0-9a-f]{40}$/i.test(process.env.RENDER_GIT_COMMIT || "")
    ? process.env.RENDER_GIT_COMMIT.toLowerCase()
    : null;

const ALLOWED_ORIGIN =
  process.env.BALABASE_ALLOWED_ORIGIN;

const secureCookies =
  process.env.NODE_ENV === "production";

const DATABASE_PATH =
  process.env.BALABASE_DATABASE_PATH ||
  "./data/balabase-database.sqlite";

const USER_DATABASE_PATH =
  process.env.BALABASE_USERS_DATABASE_PATH ||
  "./data/balabase-users.sqlite";

const SESSION_DATABASE_PATH =
  process.env.BALABASE_SESSIONS_DATABASE_PATH ||
  "./data/balabase-sessions.sqlite";

const PROJECTS_PATH =
  process.env.BALABASE_PROJECTS_PATH ||
  "./data/balabase-projects.sqlite";

const FILES_DATABASE_PATH =
  process.env.BALABASE_FILES_DATABASE_PATH ||
  "./data/balabase-files.sqlite";

const FILES_STORAGE_PATH =
  process.env.BALABASE_FILES_STORAGE_PATH ||
  "./data/balabase-files";

const FILE_QUOTAS_DATABASE_PATH =
  process.env.BALABASE_FILE_QUOTAS_DATABASE_PATH ||
  "./data/balabase-file-quotas.sqlite";

const MIGRATION_RECOVERY_AUDIT_PATH =
  process.env.BALABASE_MIGRATION_RECOVERY_AUDIT_PATH ||
  "./data/balabase-migration-recovery-audit.sqlite";

const MIGRATION_SHARDS_JSON =
  process.env.BALABASE_MIGRATION_SHARDS;

const MIGRATION_SOURCE_SHARD_ID =
  process.env.BALABASE_MIGRATION_SOURCE_SHARD_ID;

const MIGRATION_HISTORY_PATH =
  process.env.BALABASE_MIGRATION_HISTORY_PATH ||
  "./data/balabase-migration-history.sqlite";

const migrationConfigurationRequested =
  Boolean(
    MIGRATION_SHARDS_JSON ||
    MIGRATION_SOURCE_SHARD_ID ||
    process.env.BALABASE_MIGRATION_HISTORY_PATH
  );

if (
  !Number.isInteger(PORT) ||
  PORT < 1 ||
  PORT > 65535
) {
  throw new Error("Invalid server port.");
}

if (secureCookies && !ALLOWED_ORIGIN) {
  throw new Error(
    "BALABASE_ALLOWED_ORIGIN must be configured in production."
  );
}

if (!secureCookies && !ALLOWED_ORIGIN) {
  console.warn(
    "WARNING: Configure BALABASE_ALLOWED_ORIGIN."
  );
}

/*
 * VALIDATE MIGRATION CONFIGURATION
 *
 * Migration services remain disabled unless
 * explicitly configured.
 */

let migrationShards = null;

if (migrationConfigurationRequested) {
  if (
    typeof MIGRATION_SHARDS_JSON !== "string" ||
    MIGRATION_SHARDS_JSON.trim() === "" ||
    typeof MIGRATION_SOURCE_SHARD_ID !== "string" ||
    MIGRATION_SOURCE_SHARD_ID.trim() === ""
  ) {
    throw new Error(
      "Migration configuration is incomplete. Configure BALABASE_MIGRATION_SHARDS and BALABASE_MIGRATION_SOURCE_SHARD_ID."
    );
  }

  try {
    migrationShards = JSON.parse(
      MIGRATION_SHARDS_JSON
    );
  } catch {
    throw new Error(
      "BALABASE_MIGRATION_SHARDS must contain valid JSON."
    );
  }

  if (!Array.isArray(migrationShards)) {
    throw new Error(
      "BALABASE_MIGRATION_SHARDS must be a JSON array."
    );
  }

  if (!ALLOWED_ORIGIN) {
    throw new Error(
      "BALABASE_ALLOWED_ORIGIN is required when migration services are enabled."
    );
  }
}

// AUTHENTICATION SYSTEM

const authenticationSystem =
  new BalaBaseAuthenticationSystem({
    userDatabase: USER_DATABASE_PATH,
    sessionDatabase: SESSION_DATABASE_PATH,
    projectDatabase: PROJECTS_PATH
  });

/*
 * DATABASE ENGINE
 *
 * The storage provider is created through
 * the provider factory.
 *
 * SQLite remains the initial supported provider.
 */

const configuredStorageProvider =
  process.env.BALABASE_STORAGE_PROVIDER || "sqlite";

// Keep PostgreSQL runtime disabled until the complete platform data set,
// file objects, and recovery pipeline can be switched as one verified unit.
if (configuredStorageProvider === "postgres") {
  throw new Error(
    "PostgreSQL runtime activation is blocked in every environment until all platform stores, file objects, backup/restore, and isolated recovery verification are complete. The PostgreSQL adapters and migration tooling may be exercised only by their isolated tests and migration utilities."
  );
}

const providerFactories = {};

let providerMetadata;

if (configuredStorageProvider === "postgres") {
  providerFactories.postgres = () => {
    const connectionString =
      process.env.BALABASE_POSTGRES_URL;

    if (
      typeof connectionString !== "string" ||
      !connectionString.trim()
    ) {
      throw new Error(
        "BALABASE_POSTGRES_URL is required when PostgreSQL storage is selected."
      );
    }

    const poolMax = Number(
      process.env.BALABASE_POSTGRES_POOL_MAX || 5
    );

    if (
      !Number.isInteger(poolMax) ||
      poolMax < 1 ||
      poolMax > 20
    ) {
      throw new Error(
        "BALABASE_POSTGRES_POOL_MAX must be an integer from 1 to 20."
      );
    }

    const pool = new Pool({
      connectionString,
      max: poolMax,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      // TLS cannot be disabled in production.
      ssl: process.env.NODE_ENV !== "production" &&
        process.env.BALABASE_POSTGRES_SSL === "false"
          ? false
          : { rejectUnauthorized: true }
    });

    const schemaName =
      process.env.BALABASE_POSTGRES_SCHEMA || "balabase";

    return new PostgresStorageAdapter({
      pool,
      schemaName
    });
  };

  providerMetadata = {
    name: "BalaBase PostgreSQL Storage",
    version: "1.0.0",
    capabilities: {
      transactions: true,
      atomicBatch: false,
      replication: false,
      sharding: false,
      snapshots: false,
      durableWrites: false
    }
  };
}

const databaseRuntime =
  createDatabaseStorageRuntime({
    providerType: configuredStorageProvider,
    providerId:
      process.env.BALABASE_STORAGE_PROVIDER_ID,
    databasePath: DATABASE_PATH,
    providerFactories,
    providerMetadata
  });

const database = databaseRuntime.database;

console.log(
  `Core database storage provider: ${configuredStorageProvider}`
);

if (configuredStorageProvider === "postgres") {
  console.warn(
    "PostgreSQL currently backs only the core collections/records database. Authentication, sessions, projects, migration audit, and file contents remain on their configured local stores; PostgreSQL file metadata and quota stores are enabled in non-production PostgreSQL mode. Platform-wide durable-storage acceptance is not complete."
  );
}

// Remote file bytes are opt-in. Do not enable without checking provider quotas
// and possible overage billing; local mode remains the safe default.
const backupObjectStorage = TigrisObjectStorage.fromEnvironment(process.env);
const fileContentStorageProvider = process.env.BALABASE_FILE_CONTENT_STORAGE_PROVIDER || "local";
let fileContentStorage = null;
if (fileContentStorageProvider === "tigris") {
  if (!backupObjectStorage) {
    throw new Error("Tigris file content storage requires configured Tigris backup storage credentials.");
  }
  fileContentStorage = new TigrisFileContentStorage({
    objectStorage: backupObjectStorage,
    prefix: process.env.BALABASE_TIGRIS_FILE_PREFIX || "file-content"
  });
} else if (fileContentStorageProvider !== "local") {
  throw new Error("BALABASE_FILE_CONTENT_STORAGE_PROVIDER must be local or tigris.");
}

// FILE STORAGE

const postgresFilePool =
  configuredStorageProvider === "postgres"
    ? databaseRuntime.provider.pool
    : null;

const postgresSchemaName =
  process.env.BALABASE_POSTGRES_SCHEMA || "balabase";

const postgresFileMetadataStore = postgresFilePool
  ? new PostgresFileMetadataStore({
      pool: postgresFilePool,
      schemaName: postgresSchemaName
    })
  : null;

const rawFileStorage =
  new BalaBaseFileStorage({
    databasePath: FILES_DATABASE_PATH,
    storagePath: FILES_STORAGE_PATH,
    metadataStore: postgresFileMetadataStore,
    contentStore: fileContentStorage
  });

// FILE STORAGE QUOTAS

const fileStorageQuota =
  postgresFilePool
    ? new PostgresFileStorageQuota({
        pool: postgresFilePool,
        schemaName: postgresSchemaName
      })
    : new BalaBaseFileStorageQuota({
        database: rawFileStorage.database,
        databasePath: FILES_DATABASE_PATH,
        legacyDatabasePath: FILE_QUOTAS_DATABASE_PATH
      });

const fileOperationWorker = postgresFilePool
  ? new PostgresFileOperationWorker({
      pool: postgresFilePool,
      schemaName: postgresSchemaName,
      deleteStoredObject: storedName => rawFileStorage.deleteStoredObject(storedName),
      quota: fileStorageQuota
    })
  : null;

if (fileOperationWorker) {
  // Initialize the durable outbox and quota idempotency ledger before polling.
  await postgresFileMetadataStore.ensureSchema();
  await fileStorageQuota.ensureSchema();
  fileOperationWorker.onError = error => {
    console.error("BalaBase file operation worker error:", error.message);
  };
  fileOperationWorker.start();
}

const sqliteFileObjectCleanupWorker = postgresFilePool
  ? null
  : new SQLiteFileObjectCleanupWorker({
      database: rawFileStorage.database,
      deleteStoredObject: storedName => rawFileStorage.deleteStoredObject(storedName),
      onError: error => {
        console.error("BalaBase SQLite file cleanup worker error:", error.message);
      }
    });

sqliteFileObjectCleanupWorker?.start();

const fileStorage =
  createQuotaEnforcedFileStorage({
    fileStorage: rawFileStorage,
    quota: fileStorageQuota
  });

// MIGRATION RECOVERY AUDIT STORE

const migrationRecoveryAuditStore =
  new DatabaseShardMigrationRecoveryAuditStore({
    databasePath: MIGRATION_RECOVERY_AUDIT_PATH
  });

// RATE LIMITING

const authenticationRateLimit =
  new BalaBaseAuthRateLimit();

const fileStorageRateLimit =
  new BalaBaseFileStorageRateLimit();

// AUTHENTICATION ROUTES

const authenticationHandler =
  createAuthenticationRoutes(authenticationSystem, {
    secureCookies,
    allowedOrigin: ALLOWED_ORIGIN
  });

// PROJECT SERVICES

const projectStore =
  authenticationSystem.projectStore;

const projectAuthorization =
  authenticationSystem.projectAuthorization;

const sessionManager =
  authenticationSystem.sessionManager;

const securityContextAuthenticator =
  authenticationSystem.securityContextAuthenticator;

// PROJECT API

const projectHandler =
  createProjectRoutes({
    projectStore,
    securityContextAuthenticator,
    projectAuthorization
  });

// DATABASE API

const databaseHandler =
  createDatabaseRoutes({
    database,
    securityContextAuthenticator,
    projectAuthorization
  });

// FILE STORAGE API

const fileStorageHandler =
  createFileStorageRoutes({
    fileStorage,
    securityContextAuthenticator,
    projectAuthorization
  });

const protectedFileStorageHandler =
  fileStorageRateLimit.middleware(fileStorageHandler);

/*
 * DATABASE SHARD MIGRATION SERVICES
 *
 * Initialized only when explicitly configured.
 *
 * The original database remains the source.
 * Automatic routing cutover remains disabled.
 * Source deletion remains disabled.
 */

let migrationServices = null;

if (migrationConfigurationRequested) {
  migrationServices =
    createDatabaseShardMigrationServices({
      shards: migrationShards,
      sourceShardId: MIGRATION_SOURCE_SHARD_ID,
      sourceDatabasePath: DATABASE_PATH,
      historyDatabasePath: MIGRATION_HISTORY_PATH,

      securityContext:
        securityContextAuthenticator,

      projectAuthorization,

      auditWriter:
        migrationRecoveryAuditStore,

      allowedOrigin: ALLOWED_ORIGIN,

      cookieName: "balabase_session"
    });

  console.log(
    "Database shard migration services: Initialized"
  );
} else {
  console.log(
    "Database shard migration services: Disabled"
  );
}

// OPTIONAL DURABLE S3-COMPATIBLE BACKUP STORAGE (TIGRIS)
const remoteRestoreEnabled =
  process.env.BALABASE_REMOTE_RESTORE_ENABLED === "true";

if (remoteRestoreEnabled && !backupObjectStorage) {
  throw new Error(
    "Remote restore requires the Tigris backup storage provider."
  );
}

if (
  remoteRestoreEnabled &&
  secureCookies &&
  (
    !process.env.BALABASE_RESTORE_AUTHORIZATION_DATABASE_PATH ||
    process.env.BALABASE_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT !== "true"
  )
) {
  throw new Error(
    "Production remote restore requires an explicitly configured persistent authorization database path and storage acknowledgement."
  );
}

const restoreRuntime = remoteRestoreEnabled
  ? RestoreServerRuntimeFactory.create({
      objectStorage: backupObjectStorage,
      securityContextAuthenticator,
      projectAuthorization,
      allowedOrigin: ALLOWED_ORIGIN,
      secureCookies,
      authorizationDatabasePath:
        process.env.BALABASE_RESTORE_AUTHORIZATION_DATABASE_PATH ||
        "./data/balabase-restore-authorization.sqlite",
      workspaceDirectory:
        process.env.BALABASE_RESTORE_WORKSPACE_DIRECTORY ||
        "./data/restore-workspaces",
      isProduction: secureCookies,
      isPersistent:
        process.env.BALABASE_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT === "true",
      maximumBodyBytes: 65536
    })
  : null;

const restoreServerRegistration = createRestoreServerRegistration({
  enabled: remoteRestoreEnabled,
  runtime: restoreRuntime,
  rateLimiter: new BalaBaseRestoreRateLimit()
});

if (remoteRestoreEnabled) {
  await restoreServerRegistration.start();
}

// VERIFIED UPLOADED FILE CONTENT SNAPSHOTS
const fileStorageBackupService = new DatabaseFileStorageBackupService({
  storagePath: FILES_STORAGE_PATH,
  backupDirectory:
    process.env.BALABASE_BACKUP_DIRECTORY || "./data/backups",
  contentStore: fileContentStorage
});

// A private, quota-accounted fixture makes staging prove a non-empty file
// backup on every fresh service filesystem. It is removed only after the
// paired Tigris backup set and every file object pass read-after-write checks.
const BACKUP_SMOKE_FIXTURE_ENABLED =
  process.env.BALABASE_BACKUP_FILE_SMOKE_FIXTURE === "true";
const BACKUP_SMOKE_FIXTURE_OWNER = "balabase-system-backup-smoke";
const BACKUP_SMOKE_FIXTURE_PROJECT = "balabase-system-backup-smoke";
const BACKUP_SMOKE_FIXTURE_CONTENT = Buffer.from(
  "BalaBase Phase 1 remote file-backup verification fixture.\\n"
);
let backupSmokeFixture = null;

if (BACKUP_SMOKE_FIXTURE_ENABLED) {
  if (!backupObjectStorage) {
    throw new Error(
      "The file-backup smoke fixture requires configured remote object storage."
    );
  }

  // Remove only stale records in this reserved internal namespace.
  for (const existing of fileStorage.listFiles(
    BACKUP_SMOKE_FIXTURE_OWNER,
    BACKUP_SMOKE_FIXTURE_PROJECT
  )) {
    const removed = await fileStorage.deleteFile(
      BACKUP_SMOKE_FIXTURE_OWNER,
      BACKUP_SMOKE_FIXTURE_PROJECT,
      existing.id
    );
    if (removed?.success !== true) {
      throw new Error("A stale file-backup smoke fixture could not be removed.");
    }
  }

  const file = await fileStorage.upload({
    ownerId: BACKUP_SMOKE_FIXTURE_OWNER,
    projectId: BACKUP_SMOKE_FIXTURE_PROJECT,
    filename: "balabase-backup-verification.txt",
    contentType: "text/plain",
    data: BACKUP_SMOKE_FIXTURE_CONTENT
  });
  const stored = rawFileStorage.database.prepare(
    "SELECT stored_name FROM stored_files WHERE id = ?"
  ).get(file.id);
  if (!stored || typeof stored.stored_name !== "string") {
    throw new Error("The uploaded file-backup smoke fixture metadata is unavailable.");
  }
  backupSmokeFixture = Object.freeze({
    id: file.id,
    storedName: stored.stored_name,
    sizeBytes: BACKUP_SMOKE_FIXTURE_CONTENT.length,
    sha256: createHash("sha256")
      .update(BACKUP_SMOKE_FIXTURE_CONTENT)
      .digest("hex")
  });
}

// VERIFIED BACKUPS FOR EVERY REGISTERED SQLITE STORE
const databaseBackupTargets = [
  {
    id: "core",
    adapter: databaseRuntime.provider,
    sourcePath: DATABASE_PATH
  },
  {
    id: "users",
    adapter: { database: authenticationSystem.userStore.db },
    sourcePath: USER_DATABASE_PATH
  },
  {
    id: "sessions",
    adapter: { database: authenticationSystem.sessionStore.db },
    sourcePath: SESSION_DATABASE_PATH
  },
  {
    id: "projects",
    adapter: { database: authenticationSystem.projectStore.db },
    sourcePath: PROJECTS_PATH
  },
  {
    id: "file-metadata",
    adapter: { database: rawFileStorage.database },
    sourcePath: FILES_DATABASE_PATH,
    requiredTables: [
      "stored_files",
      "project_file_quotas",
      "project_file_usage",
      "owner_file_quotas",
      "file_upload_reservations",
      "file_upload_reservation_outcomes",
      "file_storage_operations",
      "file_object_cleanup_outbox",
      "file_quota_releases",
      "balabase_recovery_watermark",
      "balabase_recovery_write_history_state",
      "balabase_recovery_write_events"
    ],
    afterBackup: async ({ backup, manifestEntry, retainedEntries }) => {
      const snapshot = await fileStorageBackupService.createSnapshot({
        databaseBackupPath: backup.backupPath,
        databaseBackupSha256: backup.sha256,
        snapshotId: manifestEntry.id
      });
      const remoteSnapshot = backupObjectStorage
        ? await fileStorageBackupService.uploadSnapshot({
            directoryPath: snapshot.directoryPath,
            objectStorage: backupObjectStorage,
            databaseBackupKey: backup.remoteObject?.key
          })
        : null;
      let smokeFixtureProof = null;
      if (backupSmokeFixture) {
        const uploadedFixture = remoteSnapshot?.uploaded?.find(item =>
          item.key.endsWith("/" + backupSmokeFixture.storedName)
        );
        if (!uploadedFixture ||
            uploadedFixture.sizeBytes !== backupSmokeFixture.sizeBytes ||
            uploadedFixture.sha256 !== backupSmokeFixture.sha256) {
          throw new Error(
            "The staging file-backup fixture was not included in the remote snapshot with its expected size and SHA-256."
          );
        }
        smokeFixtureProof = Object.freeze({
          verified: true,
          key: uploadedFixture.key,
          sizeBytes: uploadedFixture.sizeBytes,
          sha256: uploadedFixture.sha256
        });
      }
      fileStorageBackupService.pruneSnapshots({
        retainedSnapshotIds: retainedEntries.map(entry => entry.id)
      });
      return {
        ...snapshot,
        remoteSnapshot,
        ...(smokeFixtureProof ? { smokeFixture: smokeFixtureProof } : {})
      };
    }
  },
  {
    id: "migration-audit",
    adapter: { database: migrationRecoveryAuditStore.database },
    sourcePath: MIGRATION_RECOVERY_AUDIT_PATH
  },
  ...(migrationServices?.backupTargets ?? [])
];

const databaseBackupSuite = createDatabaseBackupSuite({
  backupDirectory:
    process.env.BALABASE_BACKUP_DIRECTORY || "./data/backups",
  objectStorage: backupObjectStorage,
  targets: databaseBackupTargets,
  requiredPlatformTargetIds: databaseBackupTargets.map(target => target.id),
  afterSuccessfulRun: async ({ backupSet }) => {
    if (!backupSmokeFixture) return;
    const proof = backupSet?.fileSnapshot?.smokeFixture;
    if (proof?.verified !== true ||
        proof.sizeBytes !== backupSmokeFixture.sizeBytes ||
        proof.sha256 !== backupSmokeFixture.sha256) {
      throw new Error(
        "The file-backup smoke fixture cannot be cleaned up before its remote proof is verified."
      );
    }
    const removed = await fileStorage.deleteFile(
      BACKUP_SMOKE_FIXTURE_OWNER,
      BACKUP_SMOKE_FIXTURE_PROJECT,
      backupSmokeFixture.id
    );
    if (removed?.success !== true) {
      throw new Error("The verified file-backup smoke fixture could not be cleaned up.");
    }
    backupSmokeFixture = null;
  }
});

const platformRestoreEnabled =
  process.env.BALABASE_PLATFORM_RESTORE_ENABLED === "true";

if (platformRestoreEnabled && !backupObjectStorage) {
  throw new Error("Platform-wide restore requires configured remote backup storage.");
}

if (
  platformRestoreEnabled &&
  secureCookies &&
  (
    !process.env.BALABASE_PLATFORM_RESTORE_AUTHORIZATION_DATABASE_PATH ||
    process.env.BALABASE_PLATFORM_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT !== "true"
  )
) {
  throw new Error("Production platform restore requires a persistent authorization database path and explicit persistence acknowledgement.");
}

let platformRestoreRuntime = null;
if (platformRestoreEnabled) {
  const requiredTablesByTarget = {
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
      "file_upload_reservation_outcomes",
      "file_storage_operations",
      "file_object_cleanup_outbox",
      "file_quota_releases"
    ],
    "migration-audit": ["database_shard_migration_recovery_audit"]
  };
  const platformRestoreTargets = databaseBackupTargets.map(target => ({
    id: target.id,
    requiredTables: target.requiredTables ?? requiredTablesByTarget[target.id] ?? []
  }));
  platformRestoreRuntime = PlatformRestoreServerRuntimeFactory.create({
    objectStorage: backupObjectStorage,
    securityContextAuthenticator,
    allowedOrigin: ALLOWED_ORIGIN,
    secureCookies,
    isProduction: secureCookies,
    isPersistent: process.env.BALABASE_PLATFORM_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT === "true",
    authorizationDatabasePath:
      process.env.BALABASE_PLATFORM_RESTORE_AUTHORIZATION_DATABASE_PATH ||
      "./data/balabase-platform-restore-authorization.sqlite",
    workspaceDirectory:
      process.env.BALABASE_PLATFORM_RESTORE_WORKSPACE_DIRECTORY ||
      "./data/platform-restore-workspaces",
    operatorIds: parsePlatformOperatorIds(process.env.BALABASE_PLATFORM_OPERATOR_IDS),
    targets: platformRestoreTargets,
    maximumBodyBytes: 65536
  });
}

const platformRestoreServerRegistration = createPlatformRestoreServerRegistration({
  enabled: platformRestoreEnabled,
  runtime: platformRestoreRuntime,
  rateLimiter: new BalaBaseRestoreRateLimit()
});

let shuttingDown = false;

function sendJSON(
  response,
  status,
  data,
  headers = {}
) {
  if (
    response.headersSent ||
    response.writableEnded
  ) {
    return;
  }

  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });

  response.end(JSON.stringify(data));
}

function isAuditStoreHealthy(result) {
  return (
    result === true ||
    result?.connected === true ||
    result?.success === true
  );
}

function isMigrationApiRoute(pathname) {
  return /^\/api\/database\/projects\/[^/]+\/migrations(?:\/|$)/.test(
    pathname
  );
}

// HTTP SERVER

const server = createServer(
  {
    headersTimeout: 10000,
    requestTimeout: 30000,
    keepAliveTimeout: 5000,
    maxHeaderSize: 16 * 1024
  },
  async (request, response) => {
    try {
      if (shuttingDown) {
        sendJSON(
          response,
          503,
          {
            success: false,
            error: "Server is shutting down."
          },
          {
            Connection: "close"
          }
        );

        return;
      }

      let requestURL;

      try {
        requestURL = new URL(
          request.url,
          "http://localhost"
        );
      } catch {
        sendJSON(response, 400, {
          success: false,
          error: "Invalid request URL."
        });

        return;
      }

      const pathname = requestURL.pathname;

      // HEALTH CHECK

      if (pathname === "/health") {
        if (request.method !== "GET") {
          sendJSON(
            response,
            405,
            {
              success: false,
              error: "Method not allowed."
            },
            {
              Allow: "GET"
            }
          );

          return;
        }

        try {
          const [
            authenticationStatus,
            databaseStatus,
            auditStatus,
            migrationConnectionStatus,
            fileStatus,
            quotaStatus
          ] = await Promise.all([
            authenticationSystem.checkConnection(),
            database.checkConnection(),
            migrationRecoveryAuditStore.checkConnection(),
            migrationServices
              ? migrationServices.checkConnection()
              : Promise.resolve(null),
            fileStorage.checkConnection(),
            fileStorageQuota.checkConnection()
          ]);

          const auditConnected =
            isAuditStoreHealthy(auditStatus);

          const migrationConnected =
            migrationServices === null ||
            migrationConnectionStatus?.connected === true;

          const migrationStatus =
            migrationServices
              ? migrationServices.getStatus()
              : null;

          const backupStatus = databaseBackupSuite.getStatus();

          const restoreStatus =
            await restoreServerRegistration.health();

          const platformRestoreStatus =
            await platformRestoreServerRegistration.health();

          const healthy =
            authenticationStatus.success === true &&
            databaseStatus.connected === true &&
            fileStatus.connected === true &&
            quotaStatus === true &&
            auditConnected &&
            migrationConnected &&
            (restoreStatus === null || restoreStatus.healthy === true) &&
            (platformRestoreStatus === null || platformRestoreStatus.healthy === true);

          sendJSON(
            response,
            healthy ? 200 : 503,
            {
              success: healthy,
              service: "BalaBase",
              status: healthy
                ? "operational"
                : "degraded",

              deployment: {
                commitSha: deploymentCommitSha
              },

              backups: {
                ...backupStatus
              },

              remoteRestore: {
                enabled: remoteRestoreEnabled,
                ...(restoreStatus ? restoreStatus : {})
              },

              platformRestore: {
                enabled: platformRestoreEnabled,
                ...(platformRestoreStatus ? platformRestoreStatus : {})
              },

              databases: {
                users: authenticationStatus.users,
                sessions: authenticationStatus.sessions,

                projects:
                  authenticationStatus.projects.success,

                database: {
                  ...databaseStatus,

                  providerType:
                    databaseRuntime.providerType,

                  providerId:
                    databaseRuntime.providerId
                },

                files: fileStatus,

                fileQuotas: {
                  connected: quotaStatus,
                  provider: "BalaBase File Storage Quotas"
                },

                migrationRecoveryAudit: {
                  connected: auditConnected,
                  provider:
                    "BalaBase Migration Recovery Audit Store"
                },

                databaseShardMigrations: {
                  enabled: migrationServices !== null,
                  connected: migrationConnected,
                  provider:
                    "BalaBase Database Shard Migration Services",

                  ...(migrationStatus
                    ? {
                        mode: migrationStatus.mode,

                        sourceShardId:
                          migrationStatus.sourceShardId,

                        destinationShardIds:
                          migrationStatus.destinationShardIds,

                        migrationHistoryEnabled:
                          migrationStatus.migrationHistoryEnabled,

                        migrationExecutionEnabled:
                          migrationStatus.migrationExecutionEnabled,

                        automaticRoutingEnabled:
                          migrationStatus.automaticRoutingEnabled,

                        sourceDeletionEnabled:
                          migrationStatus.sourceDeletionEnabled,

                        activeExecutions:
                          migrationStatus.activeExecutions
                      }
                    : {})
                }
              }
            }
          );
        } catch {
          sendJSON(response, 503, {
            success: false,
            service: "BalaBase",
            status: "unavailable"
          });
        }

        return;
      }

      // AUTHENTICATION API

      if (pathname.startsWith("/api/auth/")) {
        let rateLimitResult;

        try {
          rateLimitResult =
            authenticationRateLimit.check({
              url: pathname,
              method: request.method,
              socket: request.socket
            });
        } catch {
          sendJSON(response, 503, {
            success: false,
            error: "Request protection is unavailable.",
            code: "RATE_LIMIT_UNAVAILABLE"
          });

          return;
        }

        if (rateLimitResult.limited) {
          const headers = {};

          if (rateLimitResult.status === 429) {
            headers["Retry-After"] = String(
              Math.max(
                1,
                Math.ceil(
                  rateLimitResult.retryAfterMs / 1000
                )
              )
            );
          }

          sendJSON(
            response,
            rateLimitResult.status,
            {
              success: false,
              error: rateLimitResult.message,

              code:
                rateLimitResult.status === 429
                  ? "RATE_LIMIT_EXCEEDED"
                  : "RATE_LIMIT_UNAVAILABLE"
            },
            headers
          );

          return;
        }

        await authenticationHandler(
          request,
          response
        );

        return;
      }

      // PROJECT API

      if (
        pathname === "/api/projects" ||
        pathname.startsWith("/api/projects/")
      ) {
        await projectHandler(request, response);

        return;
      }

      /*
       * MIGRATION API
       *
       * Must be checked before the general
       * database API route.
       */

      if (isMigrationApiRoute(pathname)) {
        if (!migrationServices) {
          sendJSON(response, 503, {
            success: false,
            error:
              "Database shard migration services are not enabled.",
            code: "MIGRATION_SERVICES_DISABLED"
          });

          return;
        }

        await migrationServices.handler(
          request,
          response
        );

        return;
      }

      // REMOTE DATABASE RESTORE API (before general database routing)
      // Let the exact route matcher decide whether this request is ours.
      // Unmatched paths must continue to normal database routing/404 handling.
      const platformRestoreRouteHandled =
        await platformRestoreServerRegistration.handle(request, response);

      if (platformRestoreRouteHandled) {
        return;
      }

      const restoreRouteHandled =
        await restoreServerRegistration.handle(request, response);

      if (restoreRouteHandled) {
        return;
      }

      // GENERAL DATABASE API

      if (pathname.startsWith("/api/database/")) {
        await databaseHandler(request, response);

        return;
      }

      // FILE STORAGE API

      if (pathname.startsWith("/api/storage/")) {
        await protectedFileStorageHandler(
          request,
          response
        );

        return;
      }

      // UNKNOWN ENDPOINT

      sendJSON(response, 404, {
        success: false,
        error: "Endpoint not found."
      });

    } catch (error) {
      console.error(
        "BALABASE REQUEST ERROR:",
        error.message
      );

      if (!response.headersSent) {
        sendJSON(response, 500, {
          success: false,
          error: "An internal server error occurred."
        });
      } else {
        response.destroy();
      }
    }
  }
);

// SERVER ERROR HANDLING

server.on("error", error => {
  console.error(
    "BALABASE SERVER ERROR:",
    error.message
  );
});

// GRACEFUL SHUTDOWN

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(
    `Received ${signal}. Shutting down BalaBase...`
  );

  server.close(async () => {
    let failed = false;

    /*
     * Migration services must close before
     * the main database connection.
     *
     * Audit storage stays available until
     * migration services have closed.
     */

    const services = [
      ["File operation worker", () => fileOperationWorker?.close()],
      [
        "Platform restore runtime",
        () => platformRestoreServerRegistration.close()
      ],

      [
        "Remote restore runtime",
        () => restoreServerRegistration.close()
      ],

      [
        "Database backup suite",
        () => databaseBackupSuite.close()
      ],

      [
        "Database shard migration services",
        () => migrationServices?.close()
      ],

      [
        "Authentication",
        () => authenticationSystem.close()
      ],

      [
        "Database",
        () => databaseRuntime.close()
      ],

      [
        "SQLite file object cleanup worker",
        () => sqliteFileObjectCleanupWorker?.close()
      ],

      [
        "File storage",
        () => rawFileStorage.close()
      ],

      [
        "File storage quotas",
        () => fileStorageQuota.close()
      ],

      [
        "Migration recovery audit",
        () => migrationRecoveryAuditStore.close()
      ]
    ];

    for (const [name, close] of services) {
      try {
        await close();

        console.log(`${name}: closed`);

      } catch (error) {
        failed = true;

        console.error(
          `${name} shutdown error:`,
          error.message
        );
      }
    }

    process.exit(failed ? 1 : 0);
  });

  server.closeIdleConnections();
}

// PROCESS SIGNAL HANDLING

process.on(
  "SIGTERM",
  () => shutdown("SIGTERM")
);

process.on(
  "SIGINT",
  () => shutdown("SIGINT")
);

// START SERVER

server.listen(PORT, HOST, () => {
  console.log("------------------------------------");
  console.log("          BALABASE BACKEND");
  console.log("------------------------------------");

  console.log(`Host: ${HOST}`);
  console.log(`Port: ${PORT}`);

  console.log("Authentication: Independent SQLite");
  console.log("Sessions: Independent SQLite");
  console.log("Projects: Independent SQLite");

  console.log(
    `Database: BalaBase Core + ${databaseRuntime.providerType}`
  );

  console.log(
    `Database provider ID: ${databaseRuntime.providerId}`
  );

  console.log(
    "File storage: Independent filesystem + SQLite"
  );

  console.log(
    "File storage quotas: Independent SQLite"
  );

  console.log(
    "Migration recovery audit: Independent SQLite"
  );

  console.log("Project API: Active");
  console.log("Database API: Active");
  console.log("File storage API: Active");
  console.log(
    remoteRestoreEnabled
      ? "Project-scoped Tigris remote restore API: Active"
      : "Project-scoped Tigris remote restore API: Disabled"
  );

  console.log(
    platformRestoreEnabled
      ? "Platform operator database restore API: Active"
      : "Platform operator database restore API: Disabled"
  );

  console.log("Project authorization: Active");

  console.log(
    "Authentication rate limiting: Active"
  );

  console.log(
    "File storage rate limiting: Active"
  );

  console.log(
    "File storage quota enforcement: Active"
  );

  console.log(
    "Migration recovery audit monitoring: Active"
  );

  console.log(
    migrationServices
      ? "Database shard migration API: Active"
      : "Database shard migration API: Disabled"
  );

  console.log(
    databaseBackupSuite.start()
      ? "Database backup suite: Active"
      : "Database backup suite: Disabled"
  );

  console.log("------------------------------------");
});
