/*
 * BALABASE SERVER STORAGE PROVIDER
 * INTEGRATION TESTS
 *
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import {
  mkdtemp,
  rm
} from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const directory = await mkdtemp(
  join(tmpdir(), "balabase-storage-integration-")
);

const HOST = "127.0.0.1";

async function findAvailablePort() {
  const probe = createNetServer();

  return new Promise((resolve, reject) => {
    probe.once("error", reject);

    probe.listen(0, HOST, () => {
      const address = probe.address();
      const port = address && typeof address === "object"
        ? address.port
        : null;

      probe.close(error => {
        if (error) {
          reject(error);
          return;
        }

        if (!Number.isInteger(port) || port < 1) {
          reject(new Error("Could not allocate an available test port."));
          return;
        }

        resolve(port);
      });
    });
  });
}

const PORT = await findAvailablePort();
const BASE_URL = `http://${HOST}:${PORT}`;

/*
 * Use node:http directly for loopback integration checks.
 * This avoids environment-configured fetch proxies from
 * intercepting requests to the local test server.
 */
function requestHttp(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      { method: "GET" },
      response => {
        let body = "";

        response.setEncoding("utf8");

        response.on("data", chunk => {
          body += chunk;
        });

        response.on("end", () => {
          resolve({
            status: response.statusCode,
            body,
            json() {
              return JSON.parse(body);
            }
          });
        });
      }
    );

    request.setTimeout(timeoutMs, () => {
      request.destroy(
        new Error("Local HTTP request timed out.")
      );
    });

    request.once("error", reject);
    request.end();
  });
}

let output = "";
let errors = "";
let serverProcess = null;
let exitPromise = null;

function captureOutput(stream, target) {
  stream.on("data", data => {
    if (target === "stdout") {
      output += data.toString();
    } else {
      errors += data.toString();
    }
  });
}

function getDiagnostics() {
  return [
    "BALABASE SERVER DIAGNOSTICS",
    `URL: ${BASE_URL}/health`,
    `Exit code: ${serverProcess?.exitCode}`,
    `Signal: ${serverProcess?.signalCode}`,
    "",
    "STDOUT:",
    output || "(empty)",
    "",
    "STDERR:",
    errors || "(empty)"
  ].join("\n");
}

async function waitForServer() {
  let lastError = null;

  for (let attempt = 0; attempt < 100; attempt++) {
    if (
      serverProcess.exitCode !== null ||
      serverProcess.signalCode !== null
    ) {
      throw new Error(
        `Server exited unexpectedly.\n${getDiagnostics()}`
      );
    }

    try {
      const response = await requestHttp(
        `${BASE_URL}/health`,
        2000
      );

      return response;
    } catch (error) {
      lastError = error;
      await delay(200);
    }
  }

  throw new Error(
    [
      "Server failed to become reachable.",
      `Last connection error: ${lastError?.stack || lastError}`,
      `Connection error code: ${lastError?.cause?.code || "unknown"}`,
      getDiagnostics()
    ].join("\n\n")
  );
}

async function stopServer() {
  if (!serverProcess) return;

  if (
    serverProcess.exitCode !== null ||
    serverProcess.signalCode !== null
  ) {
    return;
  }

  serverProcess.kill("SIGTERM");

  const result = await Promise.race([
    exitPromise.then(() => "exited"),
    delay(5000).then(() => "timeout")
  ]);

  if (result === "timeout") {
    serverProcess.kill("SIGKILL");

    await Promise.race([
      exitPromise,
      delay(2000)
    ]);
  }
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  function check(name, callback) {
    try {
      callback();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (error) {
      failed++;
      console.error(`FAIL: ${name}`);
      console.error(error);
    }
  }

  try {
    serverProcess = spawn(
      process.execPath,
      ["src/api/server.js"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,

          PORT: String(PORT),
          HOST,

          NODE_ENV: "development",

          BALABASE_ALLOWED_ORIGIN: BASE_URL,

          BALABASE_STORAGE_PROVIDER: "sqlite",
          BALABASE_STORAGE_PROVIDER_ID:
            "integration-primary",

          BALABASE_DATABASE_PATH:
            join(directory, "database.sqlite"),

          BALABASE_USERS_DATABASE_PATH:
            join(directory, "users.sqlite"),

          BALABASE_SESSIONS_DATABASE_PATH:
            join(directory, "sessions.sqlite"),

          BALABASE_PROJECTS_PATH:
            join(directory, "projects.sqlite"),

          BALABASE_FILES_DATABASE_PATH:
            join(directory, "files.sqlite"),

          BALABASE_FILES_STORAGE_PATH:
            join(directory, "uploads"),

          BALABASE_FILE_QUOTAS_DATABASE_PATH:
            join(directory, "quotas.sqlite"),

          BALABASE_BACKUP_DIRECTORY:
            join(directory, "backups"),

          BALABASE_BACKUP_INTERVAL_MS: "3600000",

          BALABASE_MIGRATION_RECOVERY_AUDIT_PATH:
            join(directory, "migration-audit.sqlite")
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    captureOutput(serverProcess.stdout, "stdout");
    captureOutput(serverProcess.stderr, "stderr");

    exitPromise = new Promise(resolve => {
      serverProcess.once("exit", (code, signal) => {
        resolve({ code, signal });
      });
    });

    const response = await waitForServer();

    let body;

    try {
      body = await response.json();
    } catch (error) {
      throw new Error(
        `Health endpoint returned invalid JSON: ${error.message}`
      );
    }

    // Initial database backups and the linked file-content snapshot run
    // asynchronously after the HTTP server becomes reachable.
    for (
      let attempt = 0;
      attempt < 50 && body.backups?.fileContentsIncluded !== true;
      attempt++
    ) {
      await delay(100);
      const refreshed = await requestHttp(`${BASE_URL}/health`, 2000);
      body = await refreshed.json();
    }

    check("Server starts successfully", () => {
      assert.equal(response.status, 200);
    });

    check("Health response reports success", () => {
      assert.equal(body.success, true);
      assert.equal(body.status, "operational");
      assert.equal(body.platformRestore.enabled, false);
    });

    check("All registered SQLite backup schedulers are visible", () => {
      assert.equal(body.backups.enabled, true);
      // File metadata and quota intentionally share one SQLite database so
      // their writes/deletes can commit atomically; they require one scheduler.
      assert.equal(body.backups.scheduledCount, 6);
      assert.equal(body.backups.targetCount, 6);
      assert.equal(body.backups.scope, "registered_sqlite_databases");
      assert.equal(body.backups.consistency, "sequential-coordinated-not-atomic");
      assert.equal(body.backups.fileContentsIncluded, true);
      assert.equal(
        body.backups.fileContentsIncluded,
        body.backups.targets["file-metadata"].fileContentsIncluded
      );
      assert.equal(body.backups.fileSnapshot.success, true);
      assert.equal(body.backups.persistentStorageConfigured, false);
      for (const id of ["core", "users", "sessions", "projects", "file-metadata", "migration-audit"]) {
        assert.equal(body.backups.targets[id].scheduled, true);
      }
    });

    check("Database reports healthy connection", () => {
      assert.equal(
        body.databases.database.connected,
        true
      );
    });

    check("Configured SQLite provider is active", () => {
      assert.equal(
        body.databases.database.providerType,
        "sqlite"
      );

      assert.equal(
        body.databases.database.provider,
        "BalaBase SQLite"
      );
    });

    check("Configured provider ID is active", () => {
      assert.equal(
        body.databases.database.providerId,
        "integration-primary"
      );
    });

    const protectedResponse = await requestHttp(
      `${BASE_URL}/api/database/projects/test-project/collections`,
      5000
    );

    check("Database API remains protected", () => {
      assert.equal(protectedResponse.status, 401);
    });

    const platformBackupSetResponse = await requestHttp(
      `${BASE_URL}/api/platform/database/backup-sets/latest`,
      5000
    );

    check("Platform backup-set discovery remains disabled by default", () => {
      assert.equal(platformBackupSetResponse.status, 503);
    });

  } catch (error) {
    failed++;

    console.error("INTEGRATION TEST ERROR:");
    console.error(error);

    console.error("\nFULL SERVER DIAGNOSTICS:");
    console.error(getDiagnostics());

  } finally {
    try {
      await stopServer();
    } catch (error) {
      failed++;

      console.error("SERVER SHUTDOWN ERROR:");
      console.error(error);
    }

    try {
      await rm(directory, {
        recursive: true,
        force: true
      });
    } catch (error) {
      failed++;

      console.error("TEMPORARY DIRECTORY CLEANUP ERROR:");
      console.error(error);
    }
  }

  console.log("\nSTORAGE PROVIDER INTEGRATION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "ALL STORAGE PROVIDER INTEGRATION TESTS PASSED"
    );
  }
}

await runTests();
