
/*
 * BALABASE HTTP SERVER TESTS
 * Module: Server, Database and File Storage Integration
 * Version: 1.3.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const directory = await mkdtemp(
  join(tmpdir(), "balabase-server-test-")
);

const PORT = 3100 + Math.floor(Math.random() * 1000);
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
      BALABASE_DATABASE_PATH: join(directory, "database.sqlite"),
      BALABASE_PROJECTS_PATH: join(directory, "projects.sqlite"),
      BALABASE_FILES_DATABASE_PATH: join(directory, "files.sqlite"),
      BALABASE_FILES_STORAGE_PATH: join(directory, "uploads")
    },
    stdio: ["ignore", "pipe", "pipe"]
  }
);

let output = "";
let errors = "";
let passed = 0;
let failed = 0;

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

function test(name, callback) {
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

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (serverProcess.exitCode !== null ||
        serverProcess.signalCode !== null) {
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
  try {
    const healthResponse = await waitForServer();
    const healthBody = await healthResponse.json();

    test("Start the BalaBase HTTP server", () => {
      assert.equal(healthResponse.status, 200);
    });

    test("Return healthy server status", () => {
      assert.equal(healthBody.success, true);
      assert.equal(healthBody.service, "BalaBase");
      assert.equal(healthBody.status, "operational");
    });

    test("Connect independent user database", () => {
      assert.equal(healthBody.databases.users, true);
    });

    test("Connect independent session database", () => {
      assert.equal(healthBody.databases.sessions, true);
    });

    test("Connect independent project storage", () => {
      assert.equal(healthBody.databases.projects, true);
    });

    test("Connect independent database storage", () => {
      assert.equal(
        healthBody.databases.database.connected,
        true
      );

      assert.equal(
        healthBody.databases.database.provider,
        "BalaBase SQLite"
      );
    });

    test("Connect independent file storage", () => {
      assert.equal(
        healthBody.databases.files.connected,
        true
      );
    });

    const databaseResponse = await fetch(
      `${BASE_URL}/api/database/projects/test-project/collections`
    );

    test("Route database requests to database API", () => {
      assert.equal(databaseResponse.status, 401);
    });

    const fileListResponse = await fetch(
      `${BASE_URL}/api/storage/projects/test-project/files`
    );

    test("Register the file storage API route", () => {
      assert.equal(fileListResponse.status, 401);
    });

    const fileUploadResponse = await fetch(
      `${BASE_URL}/api/storage/projects/test-project/files`,
      {
        method: "POST",
        headers: {
          "X-File-Name": "test.txt",
          "Content-Type": "text/plain"
        },
        body: "BalaBase integration test"
      }
    );

    test("Protect file uploads with authentication", () => {
      assert.equal(fileUploadResponse.status, 401);
    });

    const unknownStorageResponse = await fetch(
      `${BASE_URL}/api/storage/invalid-endpoint`
    );

    test("Reject unknown file storage endpoints", () => {
      assert.equal(unknownStorageResponse.status, 404);
    });

    const unknownResponse = await fetch(
      `${BASE_URL}/unknown`
    );

    const unknownBody = await unknownResponse.json();

    test("Reject unknown server endpoints", () => {
      assert.equal(unknownResponse.status, 404);
      assert.equal(unknownBody.success, false);
    });

    const wrongMethod = await fetch(
      `${BASE_URL}/health`,
      { method: "POST" }
    );

    test("Reject unsupported health-check methods", () => {
      assert.equal(wrongMethod.status, 405);
    });

  } catch (error) {
    console.error("SERVER TEST ERROR:");
    console.error(error);
    failed++;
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

  console.log("\nBALABASE SERVER INTEGRATION TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL SERVER INTEGRATION TESTS PASSED");
  }
}

await runTests();
