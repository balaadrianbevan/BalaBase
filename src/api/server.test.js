
/*
 * BALABASE HTTP SERVER TESTS
 * Module: Server and Independent Database Integration
 * Version: 1.2.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";

const PORT = 3100 + Math.floor(Math.random() * 1000);
const HOST = "127.0.0.1";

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
      BALABASE_ALLOWED_ORIGIN: `http://${HOST}:${PORT}`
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
    if (serverProcess.exitCode !== null) {
      throw new Error(
        `Server exited unexpectedly.\n${errors}`
      );
    }

    try {
      return await fetch(
        `http://${HOST}:${PORT}/health`
      );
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

    test("Connect independent project storage", () => {
      assert.equal(healthBody.databases.projects, true);
    });

    const databaseResponse = await fetch(
      `http://${HOST}:${PORT}/api/database/projects/test-project/collections`
    );

    test("Route database requests to database API", () => {
      assert.equal(databaseResponse.status, 401);
    });

    const unknownResponse = await fetch(
      `http://${HOST}:${PORT}/unknown`
    );

    const unknownBody = await unknownResponse.json();

    test("Reject unknown server endpoints", () => {
      assert.equal(unknownResponse.status, 404);
      assert.equal(unknownBody.success, false);
    });

    const wrongMethod = await fetch(
      `http://${HOST}:${PORT}/health`,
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
    if (serverProcess.exitCode === null) {
      serverProcess.kill("SIGTERM");

      await Promise.race([
        new Promise(resolve =>
          serverProcess.once("exit", resolve)
        ),
        delay(5000)
      ]);

      if (serverProcess.exitCode === null) {
        serverProcess.kill("SIGKILL");
      }
    }
  }

  console.log("\nBALABASE SERVER TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL SERVER TESTS PASSED");
  }
}

await runTests();
