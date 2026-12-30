import assert from "node:assert/strict";
import test from "node:test";
import { waitForDeploymentSmokeCheck, runDashboardSmokeCheck } from "./deployment-smoke-check.js";

const expectedCommit = "a".repeat(40);
function healthyResponse(commitSha = expectedCommit) {
  return new Response(JSON.stringify({
    success: true, service: "BalaBase", status: "operational",
    deployment: { commitSha }
  }), { status: 200, headers: { "content-type": "application/json" } });
}

test("retries transient startup failures and accepts the exact deployed commit", async () => {
  let requests = 0;
  const sleeps = [];
  const result = await waitForDeploymentSmokeCheck("https://balabase-staging.onrender.com", expectedCommit, {
    attempts: 3, intervalMs: 25,
    fetchImplementation: async () => {
      requests += 1;
      if (requests === 1) throw new Error("service is still starting");
      if (requests === 2) return new Response("warming", { status: 503 });
      return healthyResponse();
    },
    sleepImplementation: async duration => sleeps.push(duration)
  });
  assert.equal(result.passed, true);
  assert.equal(result.deployedCommitSha, expectedCommit);
  assert.equal(requests, 3);
  assert.deepEqual(sleeps, [25, 25]);
});

test("never accepts a healthy deployment running a different commit", async () => {
  let requests = 0;
  await assert.rejects(waitForDeploymentSmokeCheck("https://balabase-staging.onrender.com", expectedCommit, {
    attempts: 2, intervalMs: 0,
    fetchImplementation: async () => { requests += 1; return healthyResponse("b".repeat(40)); },
    sleepImplementation: async () => {}
  }), /does not match expected commit/);
  assert.equal(requests, 2);
});

test("reports the final health error after exhausting readiness attempts", async () => {
  let requests = 0;
  await assert.rejects(waitForDeploymentSmokeCheck("https://balabase-staging.onrender.com", expectedCommit, {
    attempts: 3, intervalMs: 0,
    fetchImplementation: async () => { requests += 1; return new Response("not ready", { status: 503 }); },
    sleepImplementation: async () => {}
  }), /after 3 attempts: Health endpoint returned HTTP 503/);
  assert.equal(requests, 3);
});

test("rejects invalid retry limits before making a request", async () => {
  let requests = 0;
  await assert.rejects(waitForDeploymentSmokeCheck("https://balabase-staging.onrender.com", expectedCommit, {
    attempts: 0,
    fetchImplementation: async () => { requests += 1; return healthyResponse(); }
  }), /attempts must be an integer/);
  assert.equal(requests, 0);
});

test("accepts a same-origin BalaBase dashboard response", async () => {
  let requestedUrl = "";
  const html = "<title>BalaBase</title><h1>Build With Wisdom</h1><form action='/api/auth/login'></form>";
  const result = await runDashboardSmokeCheck("https://balabase-staging.onrender.com", async url => {
    requestedUrl = url;
    return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  });
  assert.equal(requestedUrl, "https://balabase-staging.onrender.com/");
  assert.equal(result.passed, true);
  assert.equal(result.status, 200);
});

test("rejects a dashboard route that returns an API error or non-HTML response", async () => {
  await assert.rejects(runDashboardSmokeCheck("https://balabase-staging.onrender.com", async () =>
    new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } })
  ), /returned HTTP 404/);
});

test("rejects an HTML page without BalaBase login wiring", async () => {
  await assert.rejects(runDashboardSmokeCheck("https://balabase-staging.onrender.com", async () =>
    new Response("<html><body>Other website</body></html>", { status: 200, headers: { "content-type": "text/html" } })
  ), /missing required BalaBase branding/);
});
