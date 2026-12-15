
/*
 * BALABASE HTTP SERVER
 * Module: Main Backend Server
 * Version: 1.0.0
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
  createAuthenticationRoutes
} from "./auth-routes.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const ALLOWED_ORIGIN = process.env.BALABASE_ALLOWED_ORIGIN;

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

const authenticationSystem =
  new BalaBaseAuthenticationSystem();

const authenticationHandler =
  createAuthenticationRoutes(authenticationSystem, {
    secureCookies,
    allowedOrigin: ALLOWED_ORIGIN
  });

let shuttingDown = false;

const server = createServer(
  {
    headersTimeout: 10000,
    requestTimeout: 20000,
    keepAliveTimeout: 5000,
    maxHeaderSize: 16 * 1024
  },
  async (request, response) => {
    if (shuttingDown) {
      response.writeHead(503, {
        "Content-Type": "application/json",
        "Connection": "close"
      });

      response.end(JSON.stringify({
        success: false,
        error: "Server is shutting down."
      }));

      return;
    }

    const pathname = new URL(
      request.url,
      "http://localhost"
    ).pathname;

    // Health endpoint
    if (pathname === "/health") {
      if (request.method !== "GET") {
        response.writeHead(405, {
          Allow: "GET",
          "Content-Type": "application/json"
        });

        response.end(JSON.stringify({
          success: false,
          error: "Method not allowed."
        }));

        return;
      }

      try {
        const databaseStatus =
          await authenticationSystem.checkConnection();

        const healthy = databaseStatus.success;

        response.writeHead(healthy ? 200 : 503, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        });

        response.end(JSON.stringify({
          success: healthy,
          service: "BalaBase",
          status: healthy ? "operational" : "degraded",
          databases: databaseStatus
        }));

      } catch {
        response.writeHead(503, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        });

        response.end(JSON.stringify({
          success: false,
          service: "BalaBase",
          status: "unavailable"
        }));
      }

      return;
    }

    // Authentication API
    if (pathname.startsWith("/api/auth/")) {
      await authenticationHandler(request, response);
      return;
    }

    // Unknown route
    response.writeHead(404, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    });

    response.end(JSON.stringify({
      success: false,
      error: "Endpoint not found."
    }));
  }
);

server.on("error", error => {
  console.error("BALABASE SERVER ERROR:", error.message);
});

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`Received ${signal}. Shutting down BalaBase...`);

  server.close(() => {
    try {
      authenticationSystem.close();
      console.log("BalaBase databases closed.");
      process.exit(0);
    } catch (error) {
      console.error("Shutdown error:", error.message);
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
  console.log("Database: Independent SQLite");
  console.log("------------------------------------");
});
