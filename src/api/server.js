
/*
 * BALABASE HTTP SERVER
 * Module: Independent Backend, Project and File Storage APIs
 * Version: 1.5.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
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

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("Invalid server port.");
}

if (secureCookies && !ALLOWED_ORIGIN) {
  throw new Error(
    "BALABASE_ALLOWED_ORIGIN must be configured in production."
  );
}

if (!secureCookies && !ALLOWED_ORIGIN) {
  console.warn("WARNING: Configure BALABASE_ALLOWED_ORIGIN.");
}

const authenticationSystem =
  new BalaBaseAuthenticationSystem({
    projectDatabase: PROJECTS_PATH
  });

const storageAdapter =
  new SQLiteStorageAdapter({
    databasePath: DATABASE_PATH
  });

const database =
  new BalaBaseDatabase(storageAdapter);

const fileStorage =
  new BalaBaseFileStorage({
    databasePath: FILES_DATABASE_PATH,
    storagePath: FILES_STORAGE_PATH
  });

const authenticationRateLimit =
  new BalaBaseAuthRateLimit();

const fileStorageRateLimit =
  new BalaBaseFileStorageRateLimit();

const authenticationHandler =
  createAuthenticationRoutes(authenticationSystem, {
    secureCookies,
    allowedOrigin: ALLOWED_ORIGIN
  });

const projectStore = authenticationSystem.projectStore;

const projectAuthorization =
  authenticationSystem.projectAuthorization;

const sessionManager =
  authenticationSystem.sessionManager;

const projectHandler = createProjectRoutes({
  projectStore,
  sessionManager,
  projectAuthorization
});

const databaseHandler = createDatabaseRoutes({
  database,
  sessionManager,
  projectAuthorization
});

const fileStorageHandler = createFileStorageRoutes({
  fileStorage,
  sessionManager,
  projectAuthorization
});

// Apply file-storage rate limiting before the storage API handler.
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
        sendJSON(response, 503, {
          success: false,
          error: "Server is shutting down."
        }, {
          Connection: "close"
        });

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
          sendJSON(response, 405, {
            success: false,
            error: "Method not allowed."
          }, {
            Allow: "GET"
          });

          return;
        }

        try {
          const [
            authenticationStatus,
            databaseStatus
          ] = await Promise.all([
            authenticationSystem.checkConnection(),
            database.checkConnection()
          ]);

          const fileStatus = fileStorage.checkConnection();

          const healthy =
            authenticationStatus.success === true &&
            databaseStatus.connected === true &&
            fileStatus.connected === true;

          sendJSON(response, healthy ? 200 : 503, {
            success: healthy,
            service: "BalaBase",
            status: healthy ? "operational" : "degraded",
            databases: {
              users: authenticationStatus.users,
              sessions: authenticationStatus.sessions,
              projects: authenticationStatus.projects.success,
              database: databaseStatus,
              files: fileStatus
            }
          });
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
          rateLimitResult = authenticationRateLimit.check({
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
                Math.ceil(rateLimitResult.retryAfterMs / 1000)
              )
            );
          }

          sendJSON(
            response,
            rateLimitResult.status,
            {
              success: false,
              error: rateLimitResult.message,
              code: rateLimitResult.status === 429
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

      // FILE STORAGE API WITH RATE LIMITING
      if (pathname.startsWith("/api/storage/")) {
        await protectedFileStorageHandler(request, response);
        return;
      }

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

server.on("error", error => {
  console.error("BALABASE SERVER ERROR:", error.message);
});

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(
    `Received ${signal}. Shutting down BalaBase...`
  );

  server.close(() => {
    let failed = false;

    for (const [name, close] of [
      ["Authentication", () => authenticationSystem.close()],
      ["Database", () => storageAdapter.close()],
      ["File storage", () => fileStorage.close()]
    ]) {
      try {
        close();
      } catch (error) {
        failed = true;
        console.error(`${name} shutdown error:`, error.message);
      }
    }

    process.exit(failed ? 1 : 0);
  });

  server.closeIdleConnections();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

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
  console.log("File storage: Independent filesystem + SQLite");
  console.log("Project API: Active");
  console.log("Database API: Active");
  console.log("File storage API: Active");
  console.log("Project authorization: Active");
  console.log("Authentication rate limiting: Active");
  console.log("File storage rate limiting: Active");
  console.log("------------------------------------");
});
