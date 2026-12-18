
/*
 * BALABASE SERVER STORAGE PROVIDER
 * INTEGRATION TESTS
 *
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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

const PORT = 4200 + Math.floor(Math.random() * 1000);
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;

const serverProcess = spawn(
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

      BALABASE_PROJECTS_PATH:
        join(directory, "projects.sqlite"),

      BALABASE_FILES_DATABASE_PATH:
        join(directory, "files.sqlite"),

      BALABASE_FILES_STORAGE_PATH:
        join(directory, "uploads"),

      BALABASE_FILE_QUOTAS_DATABASE_PATH:
        join(directory, "quotas.sqlite"),

      BALABASE_MIGRATION_RECOVERY_AUDIT_PATH:
        join(directory, "migration-audit.sqlite")
    },
    stdio: ["ignore", "pipe", "pipe"]
  }
);

let output = "";
let errors = "";

serverProcess.stdout.on("data", data => {
  output += data.toString();
});

serverProcess.stderr.on("data", data => {
  errors += data.toString();
});

const exitPromise = new Promise(resolve => {
  serverProcess.once("exit", (code, signal) => {
    resolve({ code, signal });
  });
});

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (
      serverProcess.exitCode !== null ||
      serverProcess.signalCode !== null
    ) {
      throw new Error(
        `Server exited unexpectedly.\n${errors}`
      );
    }

    try {
      return await fetch(`${BASE_URL}/health`);
    } catch {
      await delay(200);
    }
  }

  throw new Error(
    `Server failed to start.\n${output}\n${errors}`
  );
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
    const response = await waitForServer();
    const body = await response.json();

    check("Server starts successfully", () => {
      assert.equal(response.status, 200);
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

    check("Server health remains operational", () => {
      assert.equal(body.success, true);
      assert.equal(body.status, "operational");
    });

    const protectedResponse = await fetch(
      `${BASE_URL}/api/database/projects/test-project/collections`
    );

    check("Database API remains protected", () => {
      assert.equal(protectedResponse.status, 401);
    });

  } catch (error) {
    failed++;
    console.error("INTEGRATION TEST ERROR:");
    console.error(error);
  } finally {
    if (
      serverProcess.exitCode === null &&
      serverProcess.signalCode === null
    ) {
      serverProcess.kill("SIGTERM");

      const result = await Promise.race([
        exitPromise.then(() => "exited"),
        delay(5000).then(() => "timeout")
      ]);

      if (result === "timeout") {
        serverProcess.kill("SIGKILL");
        await exitPromise;
      }
    }

    await rm(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\nSTORAGE PROVIDER INTEGRATION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL STORAGE PROVIDER INTEGRATION TESTS PASSED");
  }
}

await runTests();
  
