
/*
 * BALABASE HTTP SERVER
 * Module: Independent Backend, Project and File Storage APIs
 * Version: 1.9.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 */

import { createServer } from "node:http";
import process from "node:process";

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
  SQLiteStorageAdapter
} from "../storage/sqlite-adapter.js";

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
  BalaBaseDatabase
} from "../core/database.js";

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

const ALLOWED_ORIGIN =
  process.env.BALABASE_ALLOWED_ORIGIN;

const secureCookies =
  process.env.NODE_ENV === "production";

const DATABASE_PATH =
  process.env.BALABASE_DATABASE_PATH ||
  "./data/balabase-database.sqlite";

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

// AUTHENTICATION SYSTEM

const authenticationSystem =
  new BalaBaseAuthenticationSystem({
    projectDatabase: PROJECTS_PATH
  });

// DATABASE ENGINE

const storageAdapter =
  new SQLiteStorageAdapter({
    databasePath: DATABASE_PATH
  });

const database =
  new BalaBaseDatabase(storageAdapter);

// ORIGINAL FILE STORAGE ENGINE

const rawFileStorage =
  new BalaBaseFileStorage({
    databasePath: FILES_DATABASE_PATH,
    storagePath: FILES_STORAGE_PATH
  });

// INDEPENDENT FILE STORAGE QUOTA ENGINE

const fileStorageQuota =
  new BalaBaseFileStorageQuota({
    databasePath: FILE_QUOTAS_DATABASE_PATH
  });

// CONNECT QUOTAS TO FILE STORAGE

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

// APPLY FILE STORAGE RATE LIMITING

const protectedFileStorageHandler =
  fileStorageRateLimit.middleware(fileStorageHandler);

let shuttingDown = false;

function sendJSON(response, status, data, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });

  response.end(JSON.stringify(data));
}

// NORMALIZE AUDIT STORE HEALTH RESULT

function isAuditStoreHealthy(result) {
  return (
    result === true ||
    result?.connected === true ||
    result?.success === true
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
            auditStatus
          ] = await Promise.all([
            authenticationSystem.checkConnection(),
            database.checkConnection(),
            migrationRecoveryAuditStore.checkConnection()
          ]);

          const fileStatus =
            fileStorage.checkConnection();

          const quotaStatus =
            fileStorageQuota.checkConnection();

          const auditConnected =
            isAuditStoreHealthy(auditStatus);

          const healthy =
            authenticationStatus.success === true &&
            databaseStatus.connected === true &&
            fileStatus.connected === true &&
            quotaStatus === true &&
            auditConnected;

          sendJSON(
            response,
            healthy ? 200 : 503,
            {
              success: healthy,
              service: "BalaBase",
              status: healthy
                ? "operational"
                : "degraded",

              databases: {
                users: authenticationStatus.users,
                sessions: authenticationStatus.sessions,
                projects:
                  authenticationStatus.projects.success,

                database: databaseStatus,
                files: fileStatus,

                fileQuotas: {
                  connected: quotaStatus,
                  provider: "BalaBase File Storage Quotas"
                },

                migrationRecoveryAudit: {
                  connected: auditConnected,
                  provider:
                    "BalaBase Migration Recovery Audit Store"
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

        await authenticationHandler(request, response);

        return;
      }

      // PROJECT MANAGEMENT API

      if (
        pathname === "/api/projects" ||
        pathname.startsWith("/api/projects/")
      ) {
        await projectHandler(request, response);

        return;
      }

      // DATABASE API

      if (pathname.startsWith("/api/database/")) {
        await databaseHandler(request, response);

        return;
      }

      // FILE STORAGE API WITH QUOTA AND RATE LIMITING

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

    const services = [
      [
        "Authentication",
        () => authenticationSystem.close()
      ],
      [
        "Database",
        () => storageAdapter.close()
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

  console.log("Database: BalaBase Core + SQLite");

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

  console.log("------------------------------------");
});
