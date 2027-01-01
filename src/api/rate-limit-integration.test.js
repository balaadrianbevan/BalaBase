
/*
 * BALABASE RATE LIMIT INTEGRATION TESTS
 * Module: HTTP Authentication Protection
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const testDirectory = mkdtempSync(
  path.join(os.tmpdir(), "balabase-rate-limit-test-")
);

const HOST = "127.0.0.1";
const PORT = 3000 + Math.floor(Math.random() * 1000);
const ORIGIN = `http://${HOST}:${PORT}`;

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
      BALABASE_ALLOWED_ORIGIN: ORIGIN,
      BALABASE_RATE_LIMIT_DATABASE_PATH:
        path.join(testDirectory, "rate-limits.sqlite")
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
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

async function waitForServer() {
  // The server initializes multiple persistent stores and CI runners can be
  // heavily contended after the full database suite. Keep probes bounded but
  // allow a 30-second cold-start window before declaring a real failure.
  for (let attempt = 0; attempt < 120; attempt++) {
    if (serverProcess.exitCode !== null) {
      throw new Error(
        `Server exited unexpectedly.\n${errors}`
      );
    }

    try {
      return await fetch(`${ORIGIN}/health`, {
        signal: AbortSignal.timeout(1000)
      });
    } catch {
      await delay(250);
    }
  }

  throw new Error(
    `Server did not start.\n${output}\n${errors}`
  );
}

async function sendLoginRequest() {
  return fetch(`${ORIGIN}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": ORIGIN
    },
    body: JSON.stringify({
      email: "rate-limit-test@example.com",
      password: "TestPassword123!"
    })
  });
}

async function runTests() {
  try {
    const healthResponse = await waitForServer();

    test("Start BalaBase HTTP server", () => {
      assert.ok(healthResponse.status < 600);
    });

    const responses = [];

    for (let i = 0; i < 5; i++) {
      responses.push(await sendLoginRequest());
    }

    test("Allow five login requests within the limit", () => {
      for (const response of responses) {
        assert.notEqual(response.status, 429);
      }
    });

    const blockedResponse = await sendLoginRequest();

    test("Block the sixth login request", () => {
      assert.equal(blockedResponse.status, 429);
    });

    const blockedBody = await blockedResponse.json();

    test("Return the rate-limit error code", () => {
      assert.equal(
        blockedBody.code,
        "RATE_LIMIT_EXCEEDED"
      );
    });

    test("Provide Retry-After response header", () => {
      assert.ok(
        Number(blockedResponse.headers.get("Retry-After")) > 0
      );
    });

  } catch (error) {
    console.error("INTEGRATION TEST ERROR:");
    console.error(error);
    console.error(errors);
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

  rmSync(testDirectory, {
    recursive: true,
    force: true
  });

  console.log("\nBALABASE RATE LIMIT INTEGRATION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL INTEGRATION TESTS PASSED");
  }
}

await runTests();
