
/*
 * BALABASE HTTP SERVER
 * Module: Main Backend Server
 * Version: 1.1.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22+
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
  createAuthenticationRoutes
} from "./auth-routes.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const ALLOWED_ORIGIN =
  process.env.BALABASE_ALLOWED_ORIGIN;

const secureCookies =
  process.env.NODE_ENV === "production";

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
    "WARNING: Development mode. Set BALABASE_ALLOWED_ORIGIN before testing browser requests."
  );
}

// Initialize authentication system.
const authenticationSystem =
  new BalaBaseAuthenticationSystem();

// Initialize authentication rate protection.
const authenticationRateLimit =
  new BalaBaseAuthRateLimit();

// Initialize authentication routes.
const authenticationHandler =
  createAuthenticationRoutes(authenticationSystem, {
    secureCookies,
    allowedOrigin: ALLOWED_ORIGIN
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

      // Parse the requested URL safely.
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

      // Health endpoint.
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
          const databaseStatus =
            await authenticationSystem.checkConnection();

          const healthy = databaseStatus.success;

          sendJSON(response, healthy ? 200 : 503, {
            success: healthy,
            service: "BalaBase",
            status: healthy ? "operational" : "degraded",
            databases: databaseStatus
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

      // Authentication API.
      if (pathname.startsWith("/api/auth/")) {

        // Apply rate limits using the normalized path.
        // This also prevents query strings from bypassing limits.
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

        // Reject excessive requests.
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

      // Unknown route.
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
    try {
      authenticationSystem.close();

      console.log("BalaBase databases closed.");

      process.exit(0);

    } catch (error) {
      console.error(
        "Shutdown error:",
        error.message
      );

      process.exit(1);
    }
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
  console.log("Authentication API: Available");
  console.log("Authentication Rate Limiting: Active");
  console.log("Database: Independent SQLite");
  console.log("------------------------------------");
});
