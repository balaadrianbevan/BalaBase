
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
import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { ServiceHealthRegistry } from "../operations/service-health-registry.js";
import { registerPlatformReadinessChecks } from "../operations/platform-readiness.js";
import { RequestMetricsRegistry } from "../operations/request-metrics-registry.js";
import { buildRuntimeProviderInventory } from "../operations/runtime-provider-inventory.js";
import { createPrometheusMetricsHandler } from "../operations/prometheus-metrics-handler.js";
import { resolveVersionedApiRequest } from "./versioned-api-router.js";
import process from "node:process";
import pg from "pg";

import {
  BalaBaseAuthenticationSystem
} from "../security/authentication-system.js";

import {
  BalaBaseAuthRateLimit
} from "../security/auth-rate-limit.js";
import { createAuthenticationRateLimiter, selectAuthenticationRateLimitPool } from "../security/authentication-rate-limiter-runtime.js";
import { loadPostgreSQLRateLimitPool } from "./postgresql-rate-limit-pool.js";
import { loadEmailDeliveryProvider } from "./email-delivery-provider.js";
import { loadPhoneVerificationProvider } from "./phone-verification-provider.js";
import { loadSecurityAuditAnchorProvider } from "./security-audit-anchor-provider.js";
import { SecurityAuditAnchorRuntime } from "../security/security-audit-anchor-runtime.js";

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
import { SQLiteDataContractStore } from "../contracts/sqlite-data-contract-store.js";

import {
  createFileStorageRoutes
} from "./file-storage-routes.js";
import { RealtimeEventBroker } from "../realtime/realtime-event-broker.js";
import { SQLiteRealtimeEventStore } from "../realtime/sqlite-realtime-event-store.js";
import { PostgresRealtimeEventStore } from "../realtime/postgres-realtime-event-store.js";
import { RealtimeAuthorizationPolicy } from "../realtime/realtime-authorization-policy.js";
import { createRealtimeRoutes } from "./realtime-routes.js";
import { AiProviderRegistry } from "../ai/ai-provider-registry.js";
import { createConfiguredOpenAiCompatibleProvider } from "../ai/openai-compatible-provider.js";
import { BalaBaseAiRequestService } from "../ai/ai-request-service.js";
import { SQLiteAiQuotaStore } from "../ai/ai-quota-store.js";
import { SQLiteAiConversationStore } from "../ai/ai-conversation-store.js";
import { createAiRoutes } from "./ai-routes.js";
import { AiToolAuditStore } from "../ai/ai-tool-audit-store.js";
import { createAiPlatformToolRuntime } from "../ai/ai-platform-tool-runtime.js";
import { createAiToolRoutes } from "./ai-tool-routes.js";
import { SQLiteFunctionJobQueue } from "../functions/sqlite-function-job-queue.js";
import { SQLiteFunctionJobWorker } from "../functions/sqlite-function-job-worker.js";
import { createPlatformFunctionHandlers } from "../functions/platform-function-handlers.js";
import { createFunctionJobRoutes } from "./function-job-routes.js";
import { createDatabaseBackupSuiteRuntime } from "../storage/database-backup-suite-runtime.js";
import { DatabaseFileStorageBackupService } from "../storage/database-file-storage-backup-service.js";
import { createTigrisFileContentRuntime } from "../storage/tigris-file-content-runtime.js";
import { assessPersistentStorageConfiguration } from "../operations/persistent-storage-policy.js";
import { createRemoteRestoreServerIntegration } from "./remote-restore-server-integration.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const ALLOWED_ORIGIN =
  process.env.BALABASE_ALLOWED_ORIGIN;

const secureCookies =
  process.env.NODE_ENV === "production";

const authDatabasePool = process.env.BALABASE_AUTH_DATABASE_URL
  ? new pg.Pool({ connectionString: process.env.BALABASE_AUTH_DATABASE_URL, max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 })
  : null;

const deploymentCommitSha =
  process.env.BALABASE_COMMIT_SHA ||
  process.env.RENDER_GIT_COMMIT ||
  process.env.GITHUB_SHA ||
  null;

if (deploymentCommitSha !== null &&
    !/^[a-f0-9]{40}$/i.test(deploymentCommitSha)) {
  throw new Error("The configured deployment commit SHA must be a full 40-character Git commit SHA.");
}

const DATABASE_PATH =
  process.env.BALABASE_DATABASE_PATH ||
  "./data/balabase-database.sqlite";

const USERS_DATABASE_PATH =
  process.env.BALABASE_USERS_DATABASE_PATH ||
  "./data/balabase-users.sqlite";

const SESSIONS_DATABASE_PATH =
  process.env.BALABASE_SESSIONS_DATABASE_PATH ||
  "./data/balabase-sessions.sqlite";

const REFRESH_TOKEN_DATABASE_PATH =
  process.env.BALABASE_REFRESH_TOKEN_DATABASE_PATH ||
  "./data/balabase-refresh-tokens.sqlite";

const PASSWORD_RESET_DATABASE_PATH =
  process.env.BALABASE_PASSWORD_RESET_DATABASE_PATH ||
  "./data/balabase-password-resets.sqlite";

const EMAIL_VERIFICATION_DATABASE_PATH =
  process.env.BALABASE_EMAIL_VERIFICATION_DATABASE_PATH ||
  "./data/balabase-email-verification.sqlite";

const MFA_DATABASE_PATH =
  process.env.BALABASE_MFA_DATABASE_PATH ||
  "./data/balabase-mfa.sqlite";

const SECURITY_AUDIT_DATABASE_PATH =
  process.env.BALABASE_SECURITY_AUDIT_DATABASE_PATH ||
  "./data/balabase-security-audit.sqlite";

const AI_USAGE_DATABASE_PATH =
  process.env.BALABASE_AI_USAGE_DATABASE_PATH ||
  "./data/balabase-ai-usage.sqlite";

const AI_CONVERSATIONS_DATABASE_PATH =
  process.env.BALABASE_AI_CONVERSATIONS_DATABASE_PATH ||
  "./data/balabase-ai-conversations.sqlite";

const AUTH_RATE_LIMIT_DATABASE_PATH =
  process.env.BALABASE_RATE_LIMIT_DATABASE_PATH ||
  "./data/balabase-rate-limits.sqlite";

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

const REALTIME_EVENTS_DATABASE_PATH =
  process.env.BALABASE_REALTIME_EVENTS_DATABASE_PATH ||
  "./data/balabase-realtime-events.sqlite";

const MIGRATION_RECOVERY_AUDIT_PATH =
  process.env.BALABASE_MIGRATION_RECOVERY_AUDIT_PATH ||
  "./data/balabase-migration-recovery-audit.sqlite";

const MIGRATION_SHARDS_JSON =
  process.env.BALABASE_MIGRATION_SHARDS;

const MIGRATION_SOURCE_SHARD_ID =
  process.env.BALABASE_MIGRATION_SOURCE_SHARD_ID;

const DATA_CONTRACTS_DATABASE_PATH = process.env.BALABASE_DATA_CONTRACTS_DATABASE_PATH || "./data/balabase-data-contracts.sqlite";

const MIGRATION_HISTORY_PATH =
  process.env.BALABASE_MIGRATION_HISTORY_PATH ||
  "./data/balabase-migration-history.sqlite";

const persistentStorageRequiredValue = process.env.BALABASE_REQUIRE_PERSISTENT_STORAGE;
if (persistentStorageRequiredValue !== undefined &&
    persistentStorageRequiredValue !== "true" &&
    persistentStorageRequiredValue !== "false") {
  throw new Error("BALABASE_REQUIRE_PERSISTENT_STORAGE must be true or false.");
}
const persistentStorageAssessment = assessPersistentStorageConfiguration({
  directory: process.env.BALABASE_PERSISTENT_DATA_DIRECTORY,
  required: persistentStorageRequiredValue === "true",
  paths: {
    database: DATABASE_PATH,
    users: USERS_DATABASE_PATH,
    sessions: SESSIONS_DATABASE_PATH,
    refreshTokens: REFRESH_TOKEN_DATABASE_PATH,
    passwordResets: PASSWORD_RESET_DATABASE_PATH,
    emailVerification: EMAIL_VERIFICATION_DATABASE_PATH,
    mfa: MFA_DATABASE_PATH,
    securityAudit: SECURITY_AUDIT_DATABASE_PATH,
    aiUsage: AI_USAGE_DATABASE_PATH,
    aiConversations: AI_CONVERSATIONS_DATABASE_PATH,
    rateLimits: AUTH_RATE_LIMIT_DATABASE_PATH,
    projects: PROJECTS_PATH,
    fileMetadata: FILES_DATABASE_PATH,
    fileContent: FILES_STORAGE_PATH,
    fileQuotas: FILE_QUOTAS_DATABASE_PATH,
    realtimeEvents: REALTIME_EVENTS_DATABASE_PATH,
    migrationRecoveryAudit: MIGRATION_RECOVERY_AUDIT_PATH,
    migrationHistory: MIGRATION_HISTORY_PATH,
    dataContracts: DATA_CONTRACTS_DATABASE_PATH,
    backups: process.env.BALABASE_BACKUP_DIRECTORY || "./data/backups",
    backupManifest: process.env.BALABASE_BACKUP_MANIFEST_PATH || "./data/backup-manifest.json",
    restoreAuthorization: process.env.BALABASE_RESTORE_AUTHORIZATION_DATABASE_PATH || "./data/balabase-restore-authorization.sqlite",
    restoreWorkspaces: process.env.BALABASE_RESTORE_WORKSPACE_DIRECTORY || "./data/restore-workspaces"
  }
});
if (persistentStorageAssessment.required && !persistentStorageAssessment.configured) {
  throw new Error("Persistent storage is required, but one or more BalaBase data paths are not contained by BALABASE_PERSISTENT_DATA_DIRECTORY.");
}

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

const emailDeliveryProvider = await loadEmailDeliveryProvider({
  modulePath: process.env.BALABASE_EMAIL_DELIVERY_MODULE
});
const phoneVerificationProvider = await loadPhoneVerificationProvider({
  modulePath: process.env.BALABASE_PHONE_DELIVERY_MODULE
});
const requireVerifiedPhone = process.env.BALABASE_REQUIRE_VERIFIED_PHONE === "true";
if (requireVerifiedPhone && typeof phoneVerificationProvider?.sendPhoneVerification !== "function") {
  throw new Error("Verified-phone enforcement requires a configured trusted phone-verification delivery provider.");
}
if (phoneVerificationProvider && Buffer.byteLength(process.env.BALABASE_PHONE_VERIFICATION_SECRET || "", "utf8") < 32) {
  throw new Error("Phone verification requires BALABASE_PHONE_VERIFICATION_SECRET with at least 32 bytes.");
}
const securityAuditAnchorStore = await loadSecurityAuditAnchorProvider({
  modulePath: process.env.BALABASE_SECURITY_AUDIT_ANCHOR_MODULE
});
const requireVerifiedEmail = process.env.BALABASE_REQUIRE_VERIFIED_EMAIL === "true";
if (requireVerifiedEmail &&
    typeof emailDeliveryProvider?.sendEmailVerification !== "function") {
  throw new Error(
    "Verified-email enforcement requires a configured trusted email-verification delivery provider."
  );
}

const authenticationSystem =
  new BalaBaseAuthenticationSystem({
    userDatabase: USERS_DATABASE_PATH,
    sessionDatabase: SESSIONS_DATABASE_PATH,
    projectDatabase: PROJECTS_PATH,
    mfaEncryptionKey: process.env.BALABASE_MFA_ENCRYPTION_KEY,
    mfaDatabase: MFA_DATABASE_PATH,
    refreshTokenDatabase: REFRESH_TOKEN_DATABASE_PATH,
    passwordResetDatabase: PASSWORD_RESET_DATABASE_PATH,
    emailVerificationDatabase: EMAIL_VERIFICATION_DATABASE_PATH,
    securityAuditDatabase: SECURITY_AUDIT_DATABASE_PATH,
    requireVerifiedEmail,
    requireVerifiedPhone,
    phoneVerificationDatabase: process.env.BALABASE_PHONE_VERIFICATION_DATABASE_PATH,
    phoneVerificationSecret: process.env.BALABASE_PHONE_VERIFICATION_SECRET,
    phoneVerificationDelivery: typeof phoneVerificationProvider?.sendPhoneVerification === "function" ? phoneVerificationProvider : undefined,
    emailVerificationDelivery:
      typeof emailDeliveryProvider?.sendEmailVerification === "function"
        ? emailDeliveryProvider
        : undefined,
    passwordResetDelivery:
      typeof emailDeliveryProvider?.sendPasswordReset === "function"
        ? emailDeliveryProvider
        : undefined,
    securityNotificationDelivery:
      typeof emailDeliveryProvider?.sendSecurityNotification === "function"
        ? emailDeliveryProvider
        : undefined,
    securityAuditAnchorStore: securityAuditAnchorStore || undefined,
    postgresPool: authDatabasePool
  });

await authenticationSystem.ready;

const auditAnchorIntervalMs = process.env.BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS === undefined
  ? 60000
  : Number(process.env.BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS);
if (securityAuditAnchorStore &&
    (!Number.isSafeInteger(auditAnchorIntervalMs) ||
     auditAnchorIntervalMs < 60000 ||
     auditAnchorIntervalMs > 86400000)) {
  throw new Error("BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS must be between 60000 and 86400000.");
}
const securityAuditAnchorRuntime = securityAuditAnchorStore
  ? new SecurityAuditAnchorRuntime({
      coordinator: authenticationSystem.securityAuditAnchor,
      auditStore: authenticationSystem.securityAudit,
      intervalMs: auditAnchorIntervalMs,
      logger: console
    })
  : null;
securityAuditAnchorRuntime?.start();

/*
 * DATABASE ENGINE
 *
 * The storage provider is created through
 * the provider factory.
 *
 * SQLite remains the initial supported provider.
 */

const databaseRuntime =
  createDatabaseStorageRuntime({
    providerType:
      process.env.BALABASE_STORAGE_PROVIDER,

    providerId:
      process.env.BALABASE_STORAGE_PROVIDER_ID,

    databasePath: DATABASE_PATH
  });

const database = databaseRuntime.database;

// FILE STORAGE

const fileContentRuntime = createTigrisFileContentRuntime({ env: process.env });
const rawFileStorage =
  new BalaBaseFileStorage({
    databasePath: FILES_DATABASE_PATH,
    storagePath: FILES_STORAGE_PATH,
    contentStore: fileContentRuntime.contentStore
  });

// FILE STORAGE QUOTAS

const fileStorageQuota =
  new BalaBaseFileStorageQuota({
    databasePath: FILE_QUOTAS_DATABASE_PATH
  });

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

const postgresRateLimitPool = await loadPostgreSQLRateLimitPool({
  modulePath: process.env.BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE,
  connectionString: process.env.BALABASE_POSTGRES_RATE_LIMIT_URL
});

const authenticationRateLimitPool = selectAuthenticationRateLimitPool({
  dedicatedPool: postgresRateLimitPool,
  authenticationPool: authDatabasePool
});

const authenticationRateLimitRuntime = await createAuthenticationRateLimiter({
  postgresPool: authenticationRateLimitPool,
  sqliteDatabasePath: AUTH_RATE_LIMIT_DATABASE_PATH,
  // The dedicated pool is owned by this subsystem; the auth pool is shared
  // and is closed by the authentication database lifecycle.
  closePostgresPool: Boolean(postgresRateLimitPool)
});

const persistentAuthenticationRateLimiter =
  authenticationRateLimitRuntime.limiter;

const trustedProxyCidrs = (process.env.BALABASE_TRUSTED_PROXY_CIDRS || "")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean);

const authenticationRateLimit =
  new BalaBaseAuthRateLimit({
    limiter: persistentAuthenticationRateLimiter,
    trustedProxyCidrs
  });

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

const dataContractStore = new SQLiteDataContractStore(DATA_CONTRACTS_DATABASE_PATH);

const projectAuthorization =
  authenticationSystem.projectAuthorization;

const sessionManager =
  authenticationSystem.sessionManager;

const securityContextAuthenticator =
  authenticationSystem.securityContextAuthenticator;

// Remote recovery remains disabled unless the persistent mount is independently verified.
const remoteRestoreIntegration = createRemoteRestoreServerIntegration({
  env: process.env,
  persistentStorageAssessment,
  securityContextAuthenticator,
  projectAuthorization,
  allowedOrigin: ALLOWED_ORIGIN,
  secureCookies
});
const remoteRestoreEnabled = remoteRestoreIntegration.enabled;
const restoreServerRegistration = remoteRestoreIntegration.registration;

// PROJECT API

const projectHandler =
  createProjectRoutes({
    projectStore,
    securityContextAuthenticator,
    projectAuthorization,
    apiKeys: authenticationSystem.apiKeys,
    contractStore: dataContractStore
  });

// DATABASE API

const databaseHandler =
  createDatabaseRoutes({
    database,
    securityContextAuthenticator,
    projectAuthorization,
    apiKeys: authenticationSystem.apiKeys,
    dataContractStore
  });

// FILE STORAGE API

const fileStorageHandler =
  createFileStorageRoutes({
    fileStorage,
    securityContextAuthenticator,
    projectAuthorization,
    apiKeys: authenticationSystem.apiKeys,
    quotaStore: fileStorageQuota
  });

const protectedFileStorageHandler =
  fileStorageRateLimit.middleware(fileStorageHandler);

// Durable per-instance history supports SSE reconnect replay. Fan-out remains
// single-instance until a shared multi-host adapter is configured.
const realtimeEventStore = new SQLiteRealtimeEventStore(REALTIME_EVENTS_DATABASE_PATH);
const sharedRealtimeEnabled = process.env.BALABASE_REALTIME_SHARED_POSTGRES === "true";
if (sharedRealtimeEnabled && !authDatabasePool) {
  throw new Error("BALABASE_AUTH_DATABASE_URL is required when shared PostgreSQL realtime is enabled.");
}
const sharedRealtimeEventStore = sharedRealtimeEnabled
  ? new PostgresRealtimeEventStore({
      pool: authDatabasePool,
      retentionLimit: Number(process.env.BALABASE_REALTIME_RETENTION_LIMIT || 100000),
      maxPayloadBytes: 64 * 1024
    })
  : null;
const realtimeBroker = new RealtimeEventBroker({
  eventStore: realtimeEventStore,
  sharedEventStore: sharedRealtimeEventStore
});
if (sharedRealtimeEventStore) {
  await sharedRealtimeEventStore.start(event => realtimeBroker.receiveSharedEvent(event));
}
const realtimeAuthorizationPolicy = new RealtimeAuthorizationPolicy(projectAuthorization);
const realtimeHandler = createRealtimeRoutes({
  broker: realtimeBroker,
  authorizationPolicy: realtimeAuthorizationPolicy,
  securityContextAuthenticator,
  apiKeys: authenticationSystem.apiKeys
});

// AI API — provider registry starts empty; external inference stays disabled
// until an operator explicitly registers and enables a trusted adapter.
const aiProviderRegistry = new AiProviderRegistry();
const configuredOpenAiProvider = createConfiguredOpenAiCompatibleProvider();
if (configuredOpenAiProvider) {
  aiProviderRegistry.register("openai-compatible", configuredOpenAiProvider, { enabled: true });
}
const aiQuotaStore = new SQLiteAiQuotaStore(AI_USAGE_DATABASE_PATH);
const aiConversationStore = new SQLiteAiConversationStore(AI_CONVERSATIONS_DATABASE_PATH);
const aiRequestService = new BalaBaseAiRequestService({
  registry: aiProviderRegistry,
  projectAuthorization,
  usageStore: aiQuotaStore,
  apiKeys: authenticationSystem.apiKeys
});
const aiHandler = createAiRoutes({
  service: aiRequestService,
  securityContextAuthenticator,
  allowedOrigin: ALLOWED_ORIGIN,
  allowedOrigins: (process.env.BALABASE_AI_ALLOWED_ORIGINS || ALLOWED_ORIGIN || "")
    .split(",").map(value => value.trim()).filter(Boolean),
  projectAuthorization,
  usageStore: aiQuotaStore,
  apiKeys: authenticationSystem.apiKeys,
  conversationStore: aiConversationStore
});
const aiToolAuditStore = new AiToolAuditStore(process.env.BALABASE_AI_TOOL_AUDIT_DATABASE_PATH || "./data/balabase-ai-tool-audit.sqlite");
const aiPlatformToolRuntime = createAiPlatformToolRuntime({
  projectAuthorization,
  projectStore,
  auditStore: aiToolAuditStore
});
const aiToolHandler = createAiToolRoutes({
  registry: aiPlatformToolRuntime.registry,
  securityContextAuthenticator,
  projectAuthorization,
  allowedOrigins: (process.env.BALABASE_AI_ALLOWED_ORIGINS || ALLOWED_ORIGIN || "")
    .split(",").map(value => value.trim()).filter(Boolean)
});
const functionJobQueue = new SQLiteFunctionJobQueue(PROJECTS_PATH);

const fileContentBackupDirectory = join(
  resolve(process.env.BALABASE_BACKUP_DIRECTORY ?? "./data/backups"),
  "file-metadata"
);
const fileContentBackupService = new DatabaseFileStorageBackupService({
  storagePath: FILES_STORAGE_PATH,
  backupDirectory: fileContentBackupDirectory
});
let fileContentBackupStatus = { status: "pending" };
let fileContentRetentionStatus = { status: "pending" };

const fileContentBackupHooks = {
  afterBackup: async ({ backup, manifestEntry, remoteBackup, objectStorage, remoteRequired }) => {
    try {
      const snapshot = await fileContentBackupService.createSnapshot({
        databaseBackupPath: backup.backupPath,
        // Use the manifest's independently verified fingerprint as the
        // canonical identity for the paired file-content snapshot.
        databaseBackupSha256: manifestEntry.sha256,
        snapshotId: manifestEntry.id
      });
      let remoteSnapshot = null;
      if (remoteRequired) {
        if (!remoteBackup?.objectKey || !objectStorage) {
          throw new Error("Remote file snapshot requires its verified metadata backup object.");
        }
        remoteSnapshot = await fileContentBackupService.uploadSnapshot({
          objectStorage,
          directoryPath: snapshot.directoryPath,
          databaseBackupKey: remoteBackup.objectKey
        });
      }
      fileContentBackupStatus = {
        status: "healthy",
        snapshotId: snapshot.snapshotId,
        directoryPath: snapshot.directoryPath,
        databaseBackupSha256: snapshot.databaseBackupSha256,
        fileCount: snapshot.fileCount,
        totalBytes: snapshot.totalBytes,
        remoteSnapshot
      };
      return { success: true, ...snapshot, remoteSnapshot };
    } catch (error) {
      fileContentBackupStatus = { status: "critical", reason: "file-content-snapshot-failed" };
      throw error;
    }
  },
  afterRetention: async ({ retainedEntries, objectStorage, remoteRequired }) => {
    try {
      const retainedSnapshotIds = retainedEntries.map(entry => entry.id);
      const local = fileContentBackupService.pruneSnapshots({ retainedSnapshotIds });
      const remote = remoteRequired
        ? await fileContentBackupService.pruneRemoteSnapshots({ objectStorage, retainedSnapshotIds })
        : null;
      fileContentRetentionStatus = {
        status: "healthy",
        localRemoved: local.removed,
        remoteRemoved: remote?.removed ?? 0
      };
      return { success: true, local, remote };
    } catch (error) {
      fileContentRetentionStatus = { status: "critical", reason: "file-content-retention-failed" };
      throw error;
    }
  },
  inspectAdditionalHealth: async ({ objectStorage, remoteRequired }) => {
    if (fileContentBackupStatus.status !== "healthy" ||
        fileContentRetentionStatus.status !== "healthy") {
      return { status: "critical", reason: "file-content-backup-or-retention-not-verified" };
    }
    try {
      const local = await fileContentBackupService.verifySnapshot(fileContentBackupStatus.directoryPath);
      let remote = null;
      if (remoteRequired) {
        remote = await fileContentBackupService.verifyRemoteSnapshot({
          objectStorage,
          snapshotId: local.snapshotId,
          databaseBackupSha256: local.databaseBackupSha256
        });
        if (remote.valid !== true) return { status: "critical", reason: "remote-file-content-snapshot-verification-failed" };
      }
      return {
        status: "healthy",
        snapshotId: local.snapshotId,
        fileCount: local.fileCount,
        totalBytes: local.totalBytes,
        remoteVerified: remoteRequired ? remote.valid === true : false
      };
    } catch {
      return { status: "critical", reason: "file-content-backup-health-check-failed" };
    }
  }
};

// Every persistent SQLite store is included once. Project metadata and
// function jobs share PROJECTS_PATH, so path-based de-duplication prevents
// inconsistent duplicate snapshots of the same live database.
const databaseBackupTargets = [];
const backupTargetPaths = new Set();
function addDatabaseBackupTarget(name, databasePath, database, requiredTables = [], hooks = {}) {
  if (!database) return;
  const normalizedPath = resolve(databasePath);
  if (normalizedPath === resolve(":memory:") || backupTargetPaths.has(normalizedPath)) return;
  if (typeof database.prepare !== "function") {
    throw new TypeError(`Backup target ${name} is not an active SQLite database.`);
  }
  backupTargetPaths.add(normalizedPath);
  databaseBackupTargets.push({
    name,
    databasePath: normalizedPath,
    adapter: { database },
    requiredTables,
    ...hooks
  });
}

addDatabaseBackupTarget("core", DATABASE_PATH, databaseRuntime.provider.database, [
  "database_collections",
  "database_records"
]);
addDatabaseBackupTarget("users", USERS_DATABASE_PATH, authenticationSystem.userStore?.db);
addDatabaseBackupTarget("sessions", SESSIONS_DATABASE_PATH, authenticationSystem.sessionStore?.db);
addDatabaseBackupTarget("projects-and-functions", PROJECTS_PATH, authenticationSystem.projectStore?.db);
addDatabaseBackupTarget("refresh-tokens", REFRESH_TOKEN_DATABASE_PATH, authenticationSystem.refreshTokenStore?.db);
addDatabaseBackupTarget("password-resets", PASSWORD_RESET_DATABASE_PATH, authenticationSystem.passwordResetStore?.db);
addDatabaseBackupTarget("email-verification", EMAIL_VERIFICATION_DATABASE_PATH, authenticationSystem.emailVerificationStore?.db);
addDatabaseBackupTarget("mfa", MFA_DATABASE_PATH, authenticationSystem.mfaStore?.db);
addDatabaseBackupTarget("security-audit", SECURITY_AUDIT_DATABASE_PATH, authenticationSystem.securityAudit?.db);
addDatabaseBackupTarget("file-metadata", FILES_DATABASE_PATH, rawFileStorage.database, ["stored_files"], fileContentBackupHooks);
addDatabaseBackupTarget("file-quotas", FILE_QUOTAS_DATABASE_PATH, fileStorageQuota.database);
addDatabaseBackupTarget("migration-recovery-audit", MIGRATION_RECOVERY_AUDIT_PATH, migrationRecoveryAuditStore.database);
addDatabaseBackupTarget("ai-usage", AI_USAGE_DATABASE_PATH, aiQuotaStore.db);
if (authenticationRateLimitRuntime.provider === "sqlite") {
  addDatabaseBackupTarget("authentication-rate-limits", AUTH_RATE_LIMIT_DATABASE_PATH, authenticationRateLimitRuntime.limiter.db);
}

const databaseBackupRuntime = await createDatabaseBackupSuiteRuntime({
  targets: databaseBackupTargets
});

const platformFunctionHandlers = createPlatformFunctionHandlers({
  database,
  fileStorage,
  quotaStore: fileStorageQuota,
  projectStore,
  realtimeEventStore,
  aiQuotaStore,
  aiProviderRegistry,
  functionJobQueue
});
const functionJobWorker = new SQLiteFunctionJobWorker({
  queue: functionJobQueue,
  handlers: platformFunctionHandlers,
  workerId: `balabase-${process.env.RENDER_INSTANCE_ID || process.pid}`,
  onJobEvent: async job => realtimeBroker.publishAsync({
    projectId: job.projectId,
    topic: "functions",
    type: "function.job.updated",
    payload: {
      jobId: job.id,
      functionName: job.functionName,
      status: job.status,
      attempts: job.attempts,
      updatedAt: job.updatedAt
    }
  })
});
const functionJobHandler = createFunctionJobRoutes({
  queue: functionJobQueue,
  securityContextAuthenticator,
  projectAuthorization,
  allowedOrigin: ALLOWED_ORIGIN,
  apiKeys: authenticationSystem.apiKeys,
  availableFunctions: Object.keys(platformFunctionHandlers)
});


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

const requestMetrics = new RequestMetricsRegistry();
const prometheusMetricsHandler = createPrometheusMetricsHandler({
  registry: requestMetrics,
  token: process.env.BALABASE_METRICS_SCRAPE_TOKEN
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
    const requestStartedAt = Date.now();
    let requestMetricRecorded = false;
    response.once("finish", () => {
      if (requestMetricRecorded) return;
      requestMetricRecorded = true;
      let pathname = "/other";
      try { pathname = new URL(request.url, "http://localhost").pathname; } catch {}
      try {
        requestMetrics.record({
          method: request.method,
          pathname,
          statusCode: response.statusCode || 500,
          durationMs: Math.max(0, Date.now() - requestStartedAt)
        });
      } catch {}
    });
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

      let pathname = requestURL.pathname;

      // Versioned public paths reuse the existing trusted route handlers.
      // Authentication, rate limiting and project authorization therefore
      // remain enforced by the same underlying route implementations.
      if (pathname.startsWith("/api/v")) {
        try {
          const versionedRequest = resolveVersionedApiRequest(
            pathname,
            requestURL.search
          );
          if (versionedRequest) {
            pathname = versionedRequest.pathname;
            request.url = versionedRequest.requestUrl;
          }
        } catch (error) {
          const unsupported = error?.code === "UNSUPPORTED_API_VERSION";
          sendJSON(response, unsupported ? 404 : 400, {
            success: false,
            error: unsupported
              ? "The requested API version is not supported."
              : "The versioned API request is invalid.",
            code: error?.code || "INVALID_API_VERSION"
          });
          return;
        }
      }

      // PRIVATE PROMETHEUS SCRAPE ENDPOINT (disabled without an operator token)
      if (pathname === "/metrics") {
        prometheusMetricsHandler(request, response);
        return;
      }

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
            auditAnchorStatus,
            databaseBackupStatus,
            databaseBackupHealth,
            remoteRestoreStatus
          ] = await Promise.all([
            authenticationSystem.checkConnection(),
            database.checkConnection(),
            migrationRecoveryAuditStore.checkConnection(),

            migrationServices
              ? migrationServices.checkConnection()
              : Promise.resolve(null),
            securityAuditAnchorRuntime
              ? securityAuditAnchorRuntime.check()
              : Promise.resolve(null),
            databaseBackupRuntime.checkConnection(),
            databaseBackupRuntime.inspectBackupHealth(),
            restoreServerRegistration.health()
          ]);

          const fileStatus =
            await fileStorage.checkConnection();

          const quotaStatus =
            fileStorageQuota.checkConnection();

          const auditConnected =
            isAuditStoreHealthy(auditStatus);

          const migrationConnected =
            migrationServices === null ||
            migrationConnectionStatus?.connected === true;

          const migrationStatus =
            migrationServices
              ? migrationServices.getStatus()
              : null;

          // The shared readiness registry consumes already-observed provider
          // results, so health reporting does not issue duplicate I/O checks.
          const readinessRegistry = registerPlatformReadinessChecks(
            new ServiceHealthRegistry(),
            {
              authenticationStatus,
              databaseStatus,
              fileStatus,
              realtimeBroker,
              aiQuotaStore,
              functionJobQueue,
              fileStorageQuota,
              migrationAuditConnected: auditConnected,
              persistentStorageAssessment,
              aiProviderRegistry,
              requestMetrics,
              databaseBackupRuntime,
              databaseBackupStatus,
              databaseBackupHealth,
              migrationServices,
              migrationConnected,
              auditAnchorStatus
            }
          );
          const readiness = await readinessRegistry.inspect();
          const healthy = readiness.healthy &&
            (!remoteRestoreEnabled || remoteRestoreStatus?.healthy === true);

          sendJSON(
            response,
            healthy ? 200 : 503,
            {
              success: healthy,
              readiness,
              service: "BalaBase",
              status: healthy
                ? "operational"
                : "degraded",
              deployment: deploymentCommitSha
                ? { commitSha: deploymentCommitSha.toLowerCase() }
                : null,
              persistence: persistentStorageAssessment,
              runtime: getRuntimeProviderInventory(databaseBackupStatus, databaseBackupHealth, fileStatus, quotaStatus, databaseStatus),
              databaseBackups: {
                ...databaseBackupRuntime.getStatus(),
                connection: databaseBackupStatus,
                health: databaseBackupHealth
              },
              remoteRestore: {
                enabled: remoteRestoreEnabled,
                health: remoteRestoreStatus
              },

              databases: {
                users: authenticationStatus.users,
                sessions: authenticationStatus.sessions,
                emailVerification:
                  authenticationStatus.emailVerification,
                mfa: authenticationStatus.mfa,
                refreshTokens: authenticationStatus.refreshTokens,
                securityAudit: authenticationStatus.securityAudit,
                securityAuditAnchor: auditAnchorStatus,

                projects:
                  authenticationStatus.projects.success,

                database: {
                  ...databaseStatus,

                  providerType:
                    databaseRuntime.providerType,

                  providerId:
                    databaseRuntime.providerId,

                  committedWriteWatermark:
                    database.getCommittedWriteWatermark()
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
            await authenticationRateLimit.checkAsync({
              url: pathname,
              method: request.method,
              socket: request.socket,
              headers: request.headers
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

      // AUTHENTICATED REALTIME API
      if (pathname.startsWith("/api/realtime/")) {
        await realtimeHandler(request, response);
        return;
      }

      // AUTHENTICATED BALA AI PLATFORM TOOLS — matched before general AI routes.
      if (pathname === "/api/ai/tools" || pathname.startsWith("/api/ai/tools/")) {
        await aiToolHandler(request, response);
        return;
      }

      // AUTHENTICATED PROJECT AI API
      if (pathname.startsWith("/api/ai/")) {
        await aiHandler(request, response);
        return;
      }

      // AUTHENTICATED PROJECT FUNCTION JOB API (queue only; no code execution)
      if (pathname.startsWith("/api/functions/")) {
        await functionJobHandler(request, response);
        return;
      }

      // Remote restore is matched before the general database route.
      if (await restoreServerRegistration.handle(request, response)) {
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

      // SAME-ORIGIN DASHBOARD
      // Serving the dashboard from the API origin keeps session cookies
      // first-party and avoids cross-site cookie/CORS dependencies.
      if (
        (pathname === "/" || pathname === "/index.html") &&
        (request.method === "GET" || request.method === "HEAD")
      ) {
        try {
          const dashboard = await readFile(resolve(process.cwd(), "index.html"));
          response.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": String(dashboard.length),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "X-Frame-Options": "DENY"
          });
          response.end(request.method === "HEAD" ? undefined : dashboard);
        } catch {
          sendJSON(response, 503, {
            success: false,
            error: "The BalaBase dashboard is not available on this deployment."
          });
        }
        return;
      }

      if (pathname === "/" || pathname === "/index.html") {
        sendJSON(response, 405, {
          success: false,
          error: "Method not allowed."
        }, { Allow: "GET, HEAD" });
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
      [
        "Remote database restore runtime",
        () => restoreServerRegistration.close()
      ],
      [
        "Database backup scheduler and remote storage",
        () => databaseBackupRuntime.close()
      ],
      [
        "Realtime broker",
        () => realtimeBroker.close()
      ],
      [
        "Realtime event store",
        () => realtimeEventStore.close()
      ],
      [
        "Shared PostgreSQL realtime listener",
        () => sharedRealtimeEventStore?.close()
      ],

      [
        "AI usage store",
        () => aiQuotaStore.close()
      ],

      [
        "Function job worker",
        () => functionJobWorker.stop()
      ],
      [
        "Function job queue",
        () => functionJobQueue.close()
      ],

      [
        "Database shard migration services",
        () => migrationServices?.close()
      ],

      [
        "Security audit anchor runtime",
        () => securityAuditAnchorRuntime?.close()
      ],

      [
        "Authentication",
        () => authenticationSystem.close()
      ],
      [
        "Data contract registry",
        () => dataContractStore.close()
      ],

      [
        "Security audit anchor provider",
        () => securityAuditAnchorStore?.close?.()
      ],

      [
        "Email delivery provider",
        () => emailDeliveryProvider?.close?.()
      ],

      [
        "Authentication rate limits",
        () => authenticationRateLimitRuntime.close()
      ],

      [
        "Authentication PostgreSQL pool",
        () => authDatabasePool?.end()
      ],

      [
        "Database",
        () => databaseRuntime.close()
      ],

      [
        "File storage",
        () => rawFileStorage.close()
      ],

      [
        "Remote file content storage",
        () => fileContentRuntime.close()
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

    console.log("Request metrics snapshot:", JSON.stringify(requestMetrics.snapshot()));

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

function getRuntimeProviderInventory(databaseBackupStatus = null, databaseBackupHealth = null, fileStorageStatus = null, fileQuotaStatus = null, databaseStatus = null) {
  return buildRuntimeProviderInventory({
    authenticationSystem,
    authenticationRateLimitRuntime,
    databaseRuntime,
    databaseStatus,
    fileStorageStatus,
    fileQuotaStatus,
    rawFileStorage,
    fileStorageQuota,
    databaseBackupRuntime,
    databaseBackupStatus: databaseBackupStatus || databaseBackupRuntime.getStatus(),
    databaseBackupHealth,
    persistentStorageAssessment,
    realtimeBroker,
    realtimeEventStore,
    sharedRealtimeEventStore,
    aiProviderRegistry,
    functionJobQueue,
    functionJobWorker,
    requestMetrics,
    securityAuditAnchorStore,
    deploymentCommitSha,
    hostingProvider: process.env.RENDER ? "render" : "self-hosted"
  });
}

// START SERVER

await restoreServerRegistration.start();
server.listen(PORT, HOST, () => {
  functionJobWorker.start();
  console.log("Function job worker: Active (registered built-in handlers only)");
  console.log("------------------------------------");
  console.log("          BALABASE BACKEND");
  console.log("------------------------------------");

  console.log(`Host: ${HOST}`);
  console.log(`Port: ${PORT}`);

  const runtimeInventory = getRuntimeProviderInventory();
  console.log(`Authentication users: ${runtimeInventory.authentication.users}`);
  console.log(`Authentication sessions: ${runtimeInventory.authentication.sessions}`);
  console.log(`Projects: ${runtimeInventory.projects.store}`);

  console.log(
    `Database: BalaBase Core + ${databaseRuntime.providerType}`
  );

  console.log(
    `Database provider ID: ${databaseRuntime.providerId}`
  );

  console.log(
    `File storage: ${fileContentRuntime.provider} + SQLite metadata`
  );

  console.log(
    "File storage quotas: Independent SQLite"
  );

  console.log(
    "Migration recovery audit: Independent SQLite"
  );

  console.log(
    emailDeliveryProvider
      ? "Email delivery provider: Configured"
      : "Email delivery provider: Disabled"
  );

  console.log(
    securityAuditAnchorStore
      ? `External security audit anchoring: Active (every ${auditAnchorIntervalMs} ms)`
      : "External security audit anchoring: Disabled"
  );

  console.log(
    trustedProxyCidrs.length > 0
      ? `Trusted proxy networks: ${trustedProxyCidrs.length} configured`
      : "Trusted proxy networks: None (socket peer only)"
  );

  console.log("Project API: Active");
  console.log("Database API: Active");
  console.log("File storage API: Active");
  console.log(sharedRealtimeEventStore
    ? "Realtime API: Active (PostgreSQL shared fan-out + SSE)"
    : "Realtime API: Active (single-instance SSE; shared fan-out disabled)");
  console.log(
    `AI API: Active (providers enabled: ${aiProviderRegistry.list().filter(provider => provider.enabled).length})`
  );

  console.log("Project authorization: Active");

  console.log(
    `Authentication rate limiting: ${authenticationRateLimitRuntime.provider}`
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

  console.log("------------------------------------");
});
