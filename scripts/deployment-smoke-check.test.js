import test from "node:test";
import assert from "node:assert/strict";

import {
  runApiBoundarySmokeCheck,
  runHealthSmokeCheck,
  validateExpectedCommit,
  validateSmokeTarget,
  waitForDeploymentSmokeCheck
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
  assert.equal(result.checked, 3);
  assert.deepEqual(requested, [
    "https://api.example.com/api/auth/me",
    "https://api.example.com/api/projects",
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
