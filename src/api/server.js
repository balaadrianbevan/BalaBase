
/*
 * BALABASE HTTP SERVER
 * Module: Main Backend Server
 * Version: 1.2.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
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
  SQLiteStorageAdapter
} from "../storage/sqlite-adapter.js";

import {
  BalaBaseDatabase
} from "../core/database.js";

import {
  SQLiteProjectStore
} from "../security/sqlite-project-store.js";

import {
  BalaBaseProjectAuthorization
} from "../security/project-authorization.js";

import {
  createAuthenticationRoutes
} from "./auth-routes.js";

import {
  createDatabaseRoutes
} from "./database-routes.js";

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

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("Invalid server port.");
}

if (secureCookies && !ALLOWED_ORIGIN) {
  throw new Error(
    "BALABASE_ALLOWED_ORIGIN must be configured in production."
  );
}

if (!secureCookies && !ALLOWED_ORIGIN) {
  console.warn(
    "WARNING: Development mode. Configure BALABASE_ALLOWED_ORIGIN."
  );
}

// Initialize authentication.
const authenticationSystem =
  new BalaBaseAuthenticationSystem();

// Initialize authentication rate protection.
const authenticationRateLimit =
  new BalaBaseAuthRateLimit();

// Initialize independent SQLite database storage.
const storageAdapter =
  new SQLiteStorageAdapter({
    databasePath: DATABASE_PATH
  });

// Initialize the BalaBase database engine.
const database =
  new BalaBaseDatabase(storageAdapter);

// Initialize independent project storage.
const projectStore =
  new SQLiteProjectStore(PROJECTS_PATH);

// Initialize project authorization.
const projectAuthorization =
  new BalaBaseProjectAuthorization(projectStore);

// Initialize authentication routes.
const authenticationHandler =
  createAuthenticationRoutes(authenticationSystem, {
    secureCookies,
    allowedOrigin: ALLOWED_ORIGIN
  });

// Initialize database API routes.
const databaseHandler =
  createDatabaseRoutes({
    database,
    sessionManager: authenticationSystem.sessionManager,
    projectAuthorization
  });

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
    requestTimeout: 20000,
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
            databaseStatus,
            projectStatus
          ] = await Promise.all([
            authenticationSystem.checkConnection(),
            database.checkConnection(),
            projectStore.checkConnection()
          ]);

          const healthy =
            authenticationStatus.success === true &&
            databaseStatus.connected === true &&
            projectStatus.success === true;

          sendJSON(response, healthy ? 200 : 503, {
            success: healthy,
            service: "BalaBase",
            status: healthy ? "operational" : "degraded",
            databases: {
              users: authenticationStatus.users,
              sessions: authenticationStatus.sessions,
              database: databaseStatus,
              projects: projectStatus.success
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

      // INDEPENDENT DATABASE API
      if (pathname.startsWith("/api/database/")) {
        await databaseHandler(request, response);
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

server.on("error", error => {
  console.error(
    "BALABASE SERVER ERROR:",
    error.message
  );
});

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(
    `Received ${signal}. Shutting down BalaBase...`
  );

  server.close(() => {
    const resources = [
      ["Authentication", authenticationSystem],
      ["Project storage", projectStore],
      ["Database storage", storageAdapter]
    ];

    let failed = false;

    for (const [name, resource] of resources) {
      try {
        resource.close();
        console.log(`${name} closed.`);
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

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, HOST, () => {
  console.log("------------------------------------");
  console.log("       BALABASE BACKEND");
  console.log("------------------------------------");
  console.log(`Host: ${HOST}`);
  console.log(`Port: ${PORT}`);
  console.log("Authentication: Independent SQLite");
  console.log("Database engine: BalaBase Core");
  console.log("Database storage: Independent SQLite");
  console.log("Project storage: Independent SQLite");
  console.log("Project authorization: Active");
  console.log("Database API: Available");
  console.log("------------------------------------");
});
