import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./authenticated-staging-e2e.js", import.meta.url), "utf8");

test("authenticated staging E2E requires an explicit URL, test identity, origin and exact commit", () => {
  for (const setting of ["BALABASE_E2E_BASE_URL", "BALABASE_E2E_EMAIL", "BALABASE_E2E_PASSWORD", "BALABASE_E2E_ORIGIN", "BALABASE_EXPECTED_COMMIT"]) {
    assert.ok(source.includes(setting), `Missing required E2E setting: ${setting}`);
  }
  assert.match(source, /validateExpectedCommit\(expectedCommit\)/);
  assert.match(source, /waitForDeploymentSmokeCheck\(baseUrl, expectedCommit/);
});

test("authenticated staging E2E refuses to provision identities and requires an active verified test account", () => {
  assert.match(source, /pre-provisioned, active test identity/);
  assert.match(source, /complete email verification/);
  assert.doesNotMatch(source, /registration\/register/);
});

test("authenticated staging E2E exercises auth, projects, database and file storage", () => {
  for (const path of ["/api/auth/login", "/api/auth/me", "/api/projects", "/api/database/", "/api/storage/"]) {
    assert.ok(source.includes(path), `Missing E2E path coverage: ${path}`);
  }
  assert.match(source, /Downloaded file content did not match/);
});

test("authenticated staging E2E attempts cleanup and logout even after test failure", () => {
  assert.match(source, /finally \{/);
  assert.match(source, /file cleanup/);
  assert.match(source, /collection cleanup/);
  assert.match(source, /project cleanup/);
  assert.match(source, /logout\/session invalidation/);
});

const workflow = readFileSync(new URL("../.github/workflows/trusted-staging-e2e.yml", import.meta.url), "utf8");

test("trusted staging E2E uses only Node built-ins and does not install application dependencies", () => {
  assert.doesNotMatch(workflow, /npm install|npm ci/);
  assert.match(workflow, /node --test scripts\/authenticated-staging-e2e\.test\.js/);
  assert.match(workflow, /node --check scripts\/authenticated-staging-e2e\.js/);
});


test("authenticated staging E2E verifies storage quota accounting, API-key scopes and AI usage", () => {
  for (const path of ["/api/storage/projects/", "/quota", "/api/ai/projects/", "/api-keys/"]) {
    assert.ok(source.includes(path), `Missing integrated E2E endpoint coverage: ${path}`);
  }
  assert.match(source, /storage:read/);
  assert.match(source, /forbiddenApiKeyWrite/);
  assert.match(source, /quotaAfterUpload/);
  assert.match(source, /quotaAfterCleanup/);
  assert.ok(source.includes("let apiKeyId = null;"));
  assert.ok(source.includes("let apiKeyToken = null;"));
  assert.match(source, /apiKeyToken = null/);
  assert.match(source, /BalaAI daily usage/);
  assert.match(source, /\/api\/ai\/personal\/generate/);
  assert.match(source, /Project-free personal BalaAI generation/);
  assert.match(source, /personal BalaAI inference and account-scoped quota path/);
});


test("authenticated staging E2E executes only registered function jobs and verifies scoped results", () => {
  for (const task of ["platform.health-check", "platform.project-storage-report", "platform.ai-provider-status"]) {
    assert.ok(source.includes(task), `Missing staging function task coverage: ${task}`);
  }
  assert.match(source, /waitForFunctionJob/);
  assert.match(source, /FUNCTION_NOT_REGISTERED/);
  assert.match(source, /functions:invoke/);
  assert.match(source, /functions:read/);
  assert.match(source, /Reject function invocation using storage:read-only API key/);
  assert.match(source, /Worker storage report did not match authoritative quota bytes/);
  assert.match(source, /Function API key usage reporting/);
  assert.match(source, /function API key cleanup/);
});


test("authenticated staging E2E verifies atomic database commit and rollback isolation", () => {
  assert.match(source, /Atomic database transaction commit/);
  assert.match(source, /Rollback atomic transaction after a missing record/);
  assert.match(source, /atomic === true/);
  assert.match(source, /atomic-rollback-/);
  assert.match(source, /Reject database transaction using storage:read-only API key/);
});

test("authenticated staging E2E verifies scoped realtime publish, subscription and event replay", () => {
  assert.match(source, /realtime:publish/);
  assert.match(source, /realtime:subscribe/);
  assert.match(source, /Last-Event-ID/);
  assert.match(source, /Realtime replay did not resume after the supplied event ID/);
  assert.match(source, /Reject realtime publish using storage:read-only API key/);
  assert.match(source, /realtime subscribe API key cleanup/);
  assert.match(source, /realtime publish API key cleanup/);
});
