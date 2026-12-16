
/*
 * BALABASE SERVER AUDIT INTEGRATION TESTS
 * Module: HTTP Server and Recovery Audit Integration
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  spawn
} from "node:child_process";

import {
  createServer
} from "node:net";

import {
  mkdtemp,
  mkdir,
  rm,
  stat
} from "node:fs/promises";

import {
  tmpdir
} from "node:os";

import {
  resolve,
  join
} from "node:path";

// RESERVE AN AVAILABLE LOCAL PORT

async function reservePort() {
  const temporaryServer = createServer();

  await new Promise((resolvePromise, reject) => {
    temporaryServer.once("error", reject);

    temporaryServer.listen(
      0,
      "127.0.0.1",
      resolvePromise
    );
  });

  const address = temporaryServer.address();

  const port = address.port;

  await new Promise((resolvePromise, reject) => {
    temporaryServer.close(error => {
      if (error) reject(error);
      else resolvePromise();
    });
  });

  return port;
}

// WAIT FOR SERVER STARTUP

async function waitForServer(child, url) {
  const timeout = Date.now() + 15000;

  while (Date.now() < timeout) {
    if (child.exitCode !== null) {
      throw new Error(
        `BalaBase server exited during startup: ${child.exitCode}`
      );
    }

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(1000)
      });

      if (response.status > 0) {
        return response;
      }

    } catch {
      // Server may still be starting.
    }

    await new Promise(resolvePromise =>
      setTimeout(resolvePromise, 200)
    );
  }

  throw new Error(
    "BalaBase server did not become available."
  );
}

// WAIT FOR PROCESS EXIT

function waitForExit(child, timeoutMs = 10000) {
  if (child.exitCode !== null) {
    return Promise.resolve({
      code: child.exitCode,
      signal: child.signalCode
    });
  }

  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error(
          "BalaBase server did not shut down in time."
        )
      );
    }, timeoutMs);

    child.once("exit", (code, signal) => {
      clearTimeout(timer);

      resolvePromise({
        code,
        signal
      });
    });
  });
}

// SERVER AUDIT INTEGRATION TEST

test(
  "BalaBase HTTP server integrates migration recovery audit store",
  async () => {
    const temporaryDirectory =
      await mkdtemp(
        join(tmpdir(), "balabase-server-audit-")
      );

    const dataDirectory =
      join(temporaryDirectory, "data");

    await mkdir(dataDirectory, {
      recursive: true
    });

    const port = await reservePort();

    const serverPath = resolve(
      process.cwd(),
      "src/api/server.js"
    );

    const auditDatabasePath = join(
      dataDirectory,
      "migration-recovery-audit.sqlite"
    );

    const baseURL =
      `http://127.0.0.1:${port}`;

    let child;

    try {
      // START SERVER WITH ISOLATED DATABASES

      child = spawn(
        process.execPath,
        [serverPath],
        {
          cwd: temporaryDirectory,

          env: {
            ...process.env,

            NODE_ENV: "test",

            HOST: "127.0.0.1",
            PORT: String(port),

            BALABASE_ALLOWED_ORIGIN: baseURL,

            BALABASE_DATABASE_PATH:
              join(dataDirectory, "database.sqlite"),

            BALABASE_PROJECTS_PATH:
              join(dataDirectory, "projects.sqlite"),

            BALABASE_FILES_DATABASE_PATH:
              join(dataDirectory, "files.sqlite"),

            BALABASE_FILES_STORAGE_PATH:
              join(dataDirectory, "files"),

            BALABASE_FILE_QUOTAS_DATABASE_PATH:
              join(dataDirectory, "quotas.sqlite"),

            BALABASE_MIGRATION_RECOVERY_AUDIT_PATH:
              auditDatabasePath
          },

          stdio: "ignore"
        }
      );

      // TEST 1: SERVER STARTS

      const healthResponse =
        await waitForServer(
          child,
          `${baseURL}/health`
        );

      assert.equal(
        healthResponse.status,
        200,
        "Health endpoint should return HTTP 200."
      );

      // TEST 2: HEALTH REPORTS AUDIT CONNECTION

      const health =
        await healthResponse.json();

      assert.equal(
        health.success,
        true,
        "Server health should be successful."
      );

      assert.equal(
        health.service,
        "BalaBase"
      );

      assert.equal(
        health.databases
          .migrationRecoveryAudit.connected,
        true,
        "Migration recovery audit database should be connected."
      );

      assert.equal(
        health.databases
          .migrationRecoveryAudit.provider,
        "BalaBase Migration Recovery Audit Store"
      );

      // TEST 3: AUDIT DATABASE FILE EXISTS

      const auditFile =
        await stat(auditDatabasePath);

      assert.equal(
        auditFile.isFile(),
        true,
        "Audit database file should exist."
      );

      assert.ok(
        auditFile.size > 0,
        "Audit database should contain SQLite data."
      );

      // TEST 4: HEALTH METHOD IS READ-ONLY

      const secondHealthResponse =
        await fetch(`${baseURL}/health`);

      assert.equal(
        secondHealthResponse.status,
        200
      );

      const secondHealth =
        await secondHealthResponse.json();

      assert.equal(
        secondHealth.databases
          .migrationRecoveryAudit.connected,
        true
      );

      // TEST 5: UNKNOWN ROUTES REMAIN PROTECTED

      const unknownResponse =
        await fetch(
          `${baseURL}/api/unknown-test-endpoint`
        );

      assert.equal(
        unknownResponse.status,
        404,
        "Unknown endpoints should remain unavailable."
      );

      const unknownBody =
        await unknownResponse.json();

      assert.equal(
        unknownBody.success,
        false
      );

      // TEST 6: GRACEFUL SHUTDOWN

      child.kill("SIGTERM");

      const exitResult =
        await waitForExit(child);

      assert.equal(
        exitResult.code,
        0,
        "Server should exit successfully after graceful shutdown."
      );

      assert.equal(
        exitResult.signal,
        null
      );

      child = null;

    } finally {
      // CLEAN UP CHILD PROCESS IF A TEST FAILS

      if (child && child.exitCode === null) {
        child.kill("SIGTERM");

        try {
          await waitForExit(child, 5000);
        } catch {
          child.kill("SIGKILL");
        }
      }

      // REMOVE TEMPORARY TEST DATABASES

      await rm(temporaryDirectory, {
        recursive: true,
        force: true
      });
    }
  }
);
