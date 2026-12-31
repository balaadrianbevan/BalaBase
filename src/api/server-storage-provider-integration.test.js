/*
 * BALABASE SERVER STORAGE PROVIDER
 * INTEGRATION TESTS
 *
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

import {
  mkdtemp,
  rm,
  writeFile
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

  for (let attempt = 0; attempt < 150; attempt++) {
    if (
      serverProcess.exitCode !== null ||
      serverProcess.signalCode !== null
    ) {
      throw new Error(
        `Server exited unexpectedly.\n${getDiagnostics()}`
      );
    }

    try {
      const response = await fetch(
        `${BASE_URL}/health`,
        {
          signal: AbortSignal.timeout(2000)
        }
      );

      if (response.status === 200) return response;
      let readinessDetails = "";
      if (response.status === 503) {
        try {
          const body = await response.json();
          readinessDetails = JSON.stringify({
            readiness: body.readiness,
            databaseBackups: body.databaseBackups?.health
          });
        } catch {}
      }
      lastError = new Error(
        `Health endpoint returned HTTP ${response.status} while readiness was being established.${readinessDetails ? ` Readiness: ${readinessDetails}` : ""}`
      );
      await delay(200);
    } catch (error) {
      lastError = error;
      await delay(200);
    }
  }

  throw new Error(
    [
      "Server failed to become reachable.",
      `Last connection error: ${lastError?.stack || lastError}`,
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
  const anchorProviderPath = join(directory, "audit-anchor-provider.mjs");
  await writeFile(anchorProviderPath, `
    const anchors = new Map();
    export async function createSecurityAuditAnchorStore() {
      return {
        async appendImmutableAnchor(checkpoint) {
          if (anchors.has(checkpoint.sequenceNumber)) throw new Error("Immutable checkpoint exists.");
          anchors.set(checkpoint.sequenceNumber, Object.freeze({ ...checkpoint }));
        },
        async getImmutableAnchor(sequenceNumber) { return anchors.get(sequenceNumber) || null; },
        async getLatestImmutableAnchor() {
          return [...anchors.values()].sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0] || null;
        },
        async close() {}
      };
    }
  `);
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
          BALABASE_DATABASE_BACKUP_ENABLED: "true",
          BALABASE_BACKUP_STORAGE_PROVIDER: "local",
          BALABASE_BACKUP_DIRECTORY: join(directory, "database-backups"),
          BALABASE_BACKUP_MANIFEST_PATH: join(directory, "database-backup-manifest.json"),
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
            join(directory, "migration-audit.sqlite"),
          BALABASE_RATE_LIMIT_DATABASE_PATH:
            join(directory, "rate-limits.sqlite"),
          BALABASE_SECURITY_AUDIT_ANCHOR_MODULE: anchorProviderPath,
          BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS: "60000",
          BALABASE_COMMIT_SHA: "a".repeat(40)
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

    check("Server starts successfully", () => {
      assert.equal(response.status, 200);
    });

    check("Health response reports success and exact deployment commit", () => {
      assert.equal(body.success, true);
      assert.equal(body.status, "operational");
      assert.equal(body.deployment.commitSha, "a".repeat(40));
    });

    check("Health response explicitly reports unconfigured local persistence without claiming durability", () => {
      assert.equal(body.persistence.configured, false);
      assert.equal(body.persistence.required, false);
      assert.equal(body.persistence.status, "unconfigured");
      assert.equal(body.persistence.mountVerified, false);
      assert.ok(body.persistence.pathCount > 0);
      assert.equal(body.persistence.outsidePathCount, 0);
      assert.equal(body.persistence.unclassifiedPathCount, body.persistence.pathCount);
    });

    check("Shared readiness registry reports all critical dependencies healthy", () => {
      assert.equal(body.readiness.healthy, true);
      assert.equal(body.readiness.status, "ready");
      const names = body.readiness.services.map(service => service.name);
      assert.deepEqual(names, [
        "authentication",
        "project-api",
        "database",
        "file-storage",
        "realtime",
        "ai-usage",
        "function-job-queue",
        "file-quotas",
        "migration-audit",
        "persistent-storage-policy",
        "ai-provider-configuration",
        "request-metrics",
        "database-backups",
        "security-audit-anchor"
      ]);
      const critical = body.readiness.services.filter(service => service.critical);
      assert.ok(critical.length > 0);
      assert.ok(critical.every(service =>
        service.healthy === true && service.status === "healthy"
      ));
      for (const optionalName of [
        "persistent-storage-policy",
        "ai-provider-configuration",
        "request-metrics"
      ]) {
        const optional = body.readiness.services.find(service => service.name === optionalName);
        assert.equal(optional.critical, false);
      }
    });

    check("Database backup health reports a verified fresh SQLite backup", () => {
      assert.equal(body.databaseBackups.enabled, true);
      assert.equal(body.databaseBackups.health.status, "healthy");
      assert.ok(body.databaseBackups.targetCount >= 1);
      assert.equal(body.databaseBackups.health.backupCount, body.databaseBackups.targetCount);
      assert.equal(body.databaseBackups.health.verifiedCount, body.databaseBackups.targetCount);
      assert.equal(body.databaseBackups.health.failedCount, 0);
      assert.equal(body.databaseBackups.health.targets.length, body.databaseBackups.targetCount);
      assert.ok(body.databaseBackups.health.targets.every(target =>
        target.status === "healthy" && target.backupCount === 1 &&
        target.verifiedCount === 1 && target.failedCount === 0
      ));
      const coreBackup = body.databaseBackups.health.targets.find(target => target.name === "core");
      assert.equal(coreBackup.checks[0].watermarkAvailable, true);
      assert.equal(coreBackup.checks[0].committedWriteWatermark.sequence, 0);
      const fileMetadataBackup = body.databaseBackups.health.targets.find(target => target.name === "file-metadata");
      assert.equal(fileMetadataBackup.additional.status, "healthy");
      assert.equal(fileMetadataBackup.additional.fileCount, 0);
    });

    check("Readiness output contains no provider exception or connection details", () => {
      const serialized = JSON.stringify(body.readiness);
      assert.equal(serialized.includes("password"), false);
      assert.equal(serialized.includes("connectionString"), false);
      assert.equal(serialized.includes("stack"), false);
    });

    check("Configured immutable audit provider is active and verified", () => {
      assert.equal(body.databases.securityAuditAnchor.configured, true);
      assert.equal(body.databases.securityAuditAnchor.healthy, true);
      assert.ok(
        body.databases.securityAuditAnchor.reason === undefined ||
        body.databases.securityAuditAnchor.reason === "NO_AUDIT_EVENTS"
      );
    });

    check("Health reports the durable core committed-write watermark", () => {
      assert.deepEqual(body.databases.database.committedWriteWatermark, {
        sequence: 0,
        committedAt: null
      });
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

    const protectedResponse = await fetch(
      `${BASE_URL}/api/database/projects/test-project/collections`,
      {
        signal: AbortSignal.timeout(5000)
      }
    );

    check("Database API remains protected", () => {
      assert.equal(protectedResponse.status, 401);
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
