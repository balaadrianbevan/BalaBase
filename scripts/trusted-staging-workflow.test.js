import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../.github/workflows/trusted-staging-e2e.yml", import.meta.url), "utf8");
const authenticatedE2E = readFileSync(new URL("./authenticated-staging-e2e.js", import.meta.url), "utf8");

test("trusted staging E2E runs after successful database tests on main", () => {
  assert.match(workflow, /workflow_run:/);
  assert.match(workflow, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /github\.event\.workflow_run\.head_branch == 'main'/);
  assert.match(workflow, /\(\s*github\.event\.workflow_run\.head_branch == 'main'\s*\|\|\s*github\.event\.workflow_run\.head_branch == 'fix\/phase1-measured-recovery-slo'\s*\)\s*&&\s*github\.event\.workflow_run\.repository\.full_name == github\.repository/);
  assert.match(workflow, /github\.event\.workflow_run\.repository\.full_name == github\.repository/);
  assert.match(workflow, /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/);
});

test("trusted staging E2E keeps manual dispatch restricted to the approved candidate SHA", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /git\/ref\/heads\/fix\/phase1-measured-recovery-slo/);
  assert.match(workflow, /candidate_sha.*expected_commit|candidate_sha/);
});

test("authenticated staging E2E uses the same origin as the deployed dashboard and API", () => {
  assert.match(workflow, /BALABASE_E2E_BASE_URL: https:\/\/balabase-staging\.onrender\.com/);
  assert.match(workflow, /BALABASE_E2E_ORIGIN: https:\/\/balabase-staging\.onrender\.com/);
  assert.match(authenticatedE2E, /new URL\(origin\)\.origin !== new URL\(baseUrl\)\.origin/);
});

test("authenticated staging E2E still requires the dedicated test identity and exact deployment SHA", () => {
  assert.match(workflow, /BALABASE_E2E_EMAIL/);
  assert.match(workflow, /BALABASE_E2E_PASSWORD/);
  assert.match(workflow, /BALABASE_EXPECTED_COMMIT/);
  assert.match(workflow, /node scripts\/authenticated-staging-e2e\.js/);
});
