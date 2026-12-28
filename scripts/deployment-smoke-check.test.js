import test from "node:test";
import assert from "node:assert/strict";

import {
  runApiBoundarySmokeCheck,
  runHealthSmokeCheck,
  runRemoteBackupSmokeCheck,
  summarizeRemoteBackupDiagnostics,
  validateExpectedCommit,
  validateSmokeTarget,
  waitForDeploymentSmokeCheck,
  waitForRemoteBackupSmokeCheck
} from "./deployment-smoke-check.js";

test("accepts HTTPS targets and local HTTP targets", () => {
  assert.equal(validateSmokeTarget("https://api.example.com"), "https://api.example.com");
  assert.equal(validateSmokeTarget("http://localhost:3000"), "http://localhost:3000");
});

test("rejects insecure remote targets and URL credentials", () => {
  assert.throws(() => validateSmokeTarget("http://api.example.com"), /HTTPS/);
  assert.throws(() => validateSmokeTarget("https://user:pass@api.example.com"), /credentials/);
});

test("passes only when health endpoint reports operational", async () => {
  const result = await runHealthSmokeCheck("https://api.example.com", async (url, options) => {
    assert.equal(url, "https://api.example.com/health");
    assert.equal(options.credentials, "omit");

    return {
      status: 200,
      json: async () => ({
        success: true,
        service: "BalaBase",
        status: "operational"
      })
    };
  });

  assert.equal(result.passed, true);
  assert.equal(result.health, "operational");
});

test("rejects degraded health responses", async () => {
  await assert.rejects(
    runHealthSmokeCheck("https://api.example.com", async () => ({
      status: 503,
      json: async () => ({ success: false, service: "BalaBase", status: "degraded" })
    })),
    /HTTP 503/
  );
});

test("rejects HTTP 200 responses with an incomplete health payload", async () => {
  await assert.rejects(
    runHealthSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => ({ success: true, service: "BalaBase", status: "degraded" })
    })),
    /fully operational/
  );
});

test("checks unauthenticated boundaries without sending cookies or credentials", async () => {
  const requested = [];
  const result = await runApiBoundarySmokeCheck("https://api.example.com", async (url, options) => {
    requested.push(url);
    assert.equal(options.credentials, "omit");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");

    return {
      status: 401,
      json: async () => ({
        success: false,
        error: "Authentication required."
      })
    };
  });

  assert.equal(result.passed, true);
  assert.equal(result.checked, 4);
  assert.deepEqual(requested, [
    "https://api.example.com/api/auth/me",
    "https://api.example.com/api/projects",
    "https://api.example.com/api/database/projects/smoke-check/collections",
    "https://api.example.com/api/storage/projects/smoke-check/files"
  ]);
});

test("fails if a protected API endpoint accepts an unauthenticated request", async () => {
  let calls = 0;

  await assert.rejects(
    runApiBoundarySmokeCheck("https://api.example.com", async () => {
      calls++;
      return {
        status: calls === 2 ? 200 : 401,
        json: async () => ({
          success: calls === 2,
          error: "Authentication required."
        })
      };
    }),
    /project API returned HTTP 200/
  );
});

test("fails closed when a protected API endpoint is unavailable", async () => {
  await assert.rejects(
    runApiBoundarySmokeCheck("https://api.example.com", async () => ({
      status: 503,
      json: async () => ({
        success: false,
        error: "Temporarily unavailable."
      })
    })),
    /expected 401/
  );
});


function verifiedRemoteHealthPayload() {
  const targetIds = ["core", "users", "sessions", "projects", "file-metadata", "file-quotas", "migration-audit"];
  const targets = Object.fromEntries(targetIds.map(id => [id, { remoteStorageVerified: true }]));
  const backupSetId = "123e4567-e89b-42d3-a456-426614174000";
  const manifestKey = "file-snapshots/snapshot-1/snapshot-manifest.json";
  const fixtureProof = {
    verified: true,
    key: "file-snapshots/snapshot-1/file.bin",
    sizeBytes: 24,
    sha256: "b".repeat(64)
  };
  return {
    success: true,
    service: "BalaBase",
    status: "operational",
    backups: {
      remoteStorageConfigured: true,
      remoteWriteVerified: true,
      remoteReadVerified: true,
      remoteStorageVerified: true,
      lastBackupSetError: null,
      targetCount: targetIds.length,
      targets,
      latestBackupSet: {
        verified: true,
        backupSetId,
        sha256: "a".repeat(64),
        targetCount: targetIds.length,
        consistency: { mode: "sequential-coordinated", atomicSnapshot: false },
        fileSnapshot: { smokeFixture: fixtureProof }
      },
      fileContentsIncluded: true,
      fileSnapshot: {
        success: true,
        smokeFixture: fixtureProof,
        totalBytes: 24,
        remoteSnapshot: {
          success: true,
          manifestKey,
          fileCount: 1,
          totalBytes: 24,
          uploaded: [{
            key: "file-snapshots/snapshot-1/file.bin",
            sizeBytes: 24,
            sha256: "b".repeat(64)
          }]
        }
      },
      remoteStorageProvider: "tigris"
    }
  };
}

test("passes only when all remote database and paired file backups are read-after-write verified", async () => {
  const result = await runRemoteBackupSmokeCheck("https://api.example.com", async (url, options) => {
    assert.equal(url, "https://api.example.com/health");
    assert.equal(options.credentials, "omit");
    return { status: 200, json: async () => verifiedRemoteHealthPayload() };
  });
  assert.equal(result.passed, true);
  assert.equal(result.targetCount, 7);
  assert.equal(result.fileCount, 1);
  assert.equal(result.atomicSnapshot, false);
});

test("rejects a non-empty file snapshot when the exact staging fixture is absent", async () => {
  const payload = verifiedRemoteHealthPayload();
  delete payload.backups.latestBackupSet.fileSnapshot.smokeFixture;
  delete payload.backups.fileSnapshot.smokeFixture;

  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    /exact staging file-backup fixture/
  );
});

test("allows the staging CI database-backup gate to report missing file proof without mislabeling it verified", async () => {
  const payload = verifiedRemoteHealthPayload();
  payload.backups.fileSnapshot.totalBytes = 0;
  payload.backups.fileSnapshot.remoteSnapshot.fileCount = 0;
  payload.backups.fileSnapshot.remoteSnapshot.totalBytes = 0;
  payload.backups.fileSnapshot.remoteSnapshot.uploaded = [];

  const result = await runRemoteBackupSmokeCheck(
    "https://api.example.com",
    async () => ({ status: 200, json: async () => payload }),
    { requireFileContents: false }
  );

  assert.equal(result.passed, true);
  assert.equal(result.targetCount, 7);
  assert.equal(result.fileContentsVerified, false);
  assert.equal(result.fileCount, 0);
});

test("rejects an empty remote file snapshot instead of treating it as file-content proof", async () => {
  const payload = verifiedRemoteHealthPayload();
  payload.backups.fileSnapshot.totalBytes = 0;
  payload.backups.fileSnapshot.remoteSnapshot.fileCount = 0;
  payload.backups.fileSnapshot.remoteSnapshot.totalBytes = 0;
  payload.backups.fileSnapshot.remoteSnapshot.uploaded = [];

  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    /at least one non-empty/
  );
});

test("rejects zero-byte or incomplete remote file objects", async () => {
  const payload = verifiedRemoteHealthPayload();
  payload.backups.fileSnapshot.remoteSnapshot.uploaded[0].sizeBytes = 0;
  payload.backups.fileSnapshot.totalBytes = 0;
  payload.backups.fileSnapshot.remoteSnapshot.totalBytes = 0;

  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    /invalid uploaded-file record/
  );
});

test("rejects remote file snapshots whose reported byte totals do not match uploaded objects", async () => {
  const payload = verifiedRemoteHealthPayload();
  payload.backups.fileSnapshot.totalBytes = 25;
  payload.backups.fileSnapshot.remoteSnapshot.totalBytes = 24;

  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    /matching file-count\/byte totals/
  );
});

test("rejects configured remote storage without verified read-after-write backups", async () => {
  const payload = verifiedRemoteHealthPayload();
  payload.backups.remoteStorageConfigured = true;
  payload.backups.remoteReadVerified = false;
  payload.backups.remoteStorageVerified = false;
  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    /read-after-write verification/
  );
});

test("rejects a remote backup set missing required database targets or paired file snapshot", async () => {
  const payload = verifiedRemoteHealthPayload();
  delete payload.backups.targets["file-quotas"];
  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    /required registered database target/
  );
});

test("waits for the remote backup set to become verified", async () => {
  let calls = 0;
  let waits = 0;
  const result = await waitForRemoteBackupSmokeCheck("https://api.example.com", {
    attempts: 3,
    intervalMs: 0,
    sleepImplementation: async () => { waits++; },
    fetchImplementation: async () => {
      calls++;
      const payload = verifiedRemoteHealthPayload();
      if (calls < 3) payload.backups.remoteStorageVerified = false;
      return { status: 200, json: async () => payload };
    }
  });
  assert.equal(result.passed, true);
  assert.equal(calls, 3);
  assert.equal(waits, 2);
});


test("reports safe per-target remote backup diagnostics without exposing raw errors", () => {
  const payload = verifiedRemoteHealthPayload().backups;
  payload.remoteWriteVerified = false;
  payload.targets.core = {
    scheduled: true,
    remoteWriteVerified: false,
    remoteReadVerified: false,
    remoteStorageVerified: false,
    lastError: "HTTP 403 access denied; secret-access-key=NEVER-PRINT-THIS"
  };
  payload.targets.users = {
    scheduled: true,
    remoteWriteVerified: true,
    remoteReadVerified: false,
    remoteStorageVerified: false,
    lastError: "connect ETIMEDOUT"
  };
  const diagnostics = summarizeRemoteBackupDiagnostics(payload);
  assert.equal(diagnostics.targets.find(item => item.id === "core").lastErrorCategory, "authorization_or_signature_failure");
  assert.equal(diagnostics.targets.find(item => item.id === "users").lastErrorCategory, "network_or_timeout_failure");
  assert.equal(JSON.stringify(diagnostics).includes("NEVER-PRINT-THIS"), false);
  assert.equal(JSON.stringify(diagnostics).includes("secret-access-key"), false);
});

test("includes sanitized per-target diagnostics when remote backup verification fails", async () => {
  const payload = verifiedRemoteHealthPayload();
  payload.backups.remoteWriteVerified = false;
  payload.backups.targets.core.lastError = "HTTP 403 signature rejected";
  await assert.rejects(
    runRemoteBackupSmokeCheck("https://api.example.com", async () => ({
      status: 200,
      json: async () => payload
    })),
    error => {
      assert.match(error.message, /authorization_or_signature_failure/);
      assert.match(error.message, /"id":"core"/);
      assert.equal(error.message.includes("signature rejected"), false);
      return true;
    }
  );
});

test("validates remote backup wait bounds", async () => {
  await assert.rejects(
    waitForRemoteBackupSmokeCheck("https://api.example.com", { attempts: 0 }),
    /attempts/
  );
  await assert.rejects(
    waitForRemoteBackupSmokeCheck("https://api.example.com", { intervalMs: 60001 }),
    /interval/
  );
});

const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);

test("accepts only full Git commit SHA values for deployment identity", () => {
  assert.equal(validateExpectedCommit(COMMIT_A), COMMIT_A);
  assert.equal(validateExpectedCommit(COMMIT_A.toUpperCase()), COMMIT_A);
  assert.throws(() => validateExpectedCommit("abc123"), /full 40-character/);
  assert.throws(() => validateExpectedCommit(undefined), /full 40-character/);
});

test("passes deployment identity when the live commit matches the expected commit", async () => {
  const result = await runHealthSmokeCheck(
    "https://api.example.com",
    async () => ({
      status: 200,
      json: async () => ({
        success: true,
        service: "BalaBase",
        status: "operational",
        deployment: { commitSha: COMMIT_A }
      })
    }),
    COMMIT_A
  );

  assert.equal(result.deployedCommitSha, COMMIT_A);
});

test("fails when the health response omits a valid deployed commit identity", async () => {
  await assert.rejects(
    runHealthSmokeCheck(
      "https://api.example.com",
      async () => ({
        status: 200,
        json: async () => ({
          success: true,
          service: "BalaBase",
          status: "operational",
          deployment: { commitSha: null }
        })
      }),
      COMMIT_A
    ),
    /valid deployed commit SHA/
  );
});

test("fails when the deployed commit differs from the expected PR head", async () => {
  await assert.rejects(
    runHealthSmokeCheck(
      "https://api.example.com",
      async () => ({
        status: 200,
        json: async () => ({
          success: true,
          service: "BalaBase",
          status: "operational",
          deployment: { commitSha: COMMIT_B }
        })
      }),
      COMMIT_A
    ),
    /does not match expected commit/
  );
});

test("waits for a rolling deployment until the expected commit is reported", async () => {
  let calls = 0;
  let waits = 0;

  const result = await waitForDeploymentSmokeCheck(
    "https://api.example.com",
    COMMIT_A,
    {
      attempts: 3,
      intervalMs: 0,
      sleepImplementation: async () => { waits++; },
      fetchImplementation: async () => {
        calls++;
        return {
          status: 200,
          json: async () => ({
            success: true,
            service: "BalaBase",
            status: "operational",
            deployment: { commitSha: calls < 3 ? COMMIT_B : COMMIT_A }
          })
        };
      }
    }
  );

  assert.equal(result.deployedCommitSha, COMMIT_A);
  assert.equal(calls, 3);
  assert.equal(waits, 2);
});

test("fails after the bounded deployment identity wait expires", async () => {
  let calls = 0;

  await assert.rejects(
    waitForDeploymentSmokeCheck(
      "https://api.example.com",
      COMMIT_A,
      {
        attempts: 2,
        intervalMs: 0,
        sleepImplementation: async () => {},
        fetchImplementation: async () => {
          calls++;
          return {
            status: 200,
            json: async () => ({
              success: true,
              service: "BalaBase",
              status: "operational",
              deployment: { commitSha: COMMIT_B }
            })
          };
        }
      }
    ),
    /did not report expected commit/
  );

  assert.equal(calls, 2);
});

test("validates deployment wait bounds before polling", async () => {
  await assert.rejects(
    waitForDeploymentSmokeCheck("https://api.example.com", COMMIT_A, { attempts: 0 }),
    /attempts/
  );
  await assert.rejects(
    waitForDeploymentSmokeCheck("https://api.example.com", COMMIT_A, { intervalMs: 60001 }),
    /interval/
  );
});

test("fails fast on persistent Tigris authorization or signature failures", async () => {
  let calls = 0;
  let waits = 0;
  const payload = verifiedRemoteHealthPayload();
  payload.backups.remoteWriteVerified = false;
  payload.backups.remoteReadVerified = false;
  payload.backups.remoteStorageVerified = false;
  payload.backups.targets.core = {
    scheduled: true,
    remoteWriteVerified: false,
    remoteReadVerified: false,
    remoteStorageVerified: false,
    lastError: "HTTP 403 signature rejected"
  };

  await assert.rejects(
    waitForRemoteBackupSmokeCheck("https://api.example.com", {
      attempts: 10,
      intervalMs: 10000,
      sleepImplementation: async () => { waits++; },
      fetchImplementation: async () => {
        calls++;
        return { status: 200, json: async () => payload };
      }
    }),
    /stopped early because Tigris reported an authorization\/signature failure/
  );
  assert.equal(calls, 1);
  assert.equal(waits, 0);
});
