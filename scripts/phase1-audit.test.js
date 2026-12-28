import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzePhase1Repository
} from "./phase1-audit.js";

const validScripts = {
  test: "npm run test:phase1:repository-audit && npm run audit:phase1",
  "test:phase1:repository-audit": "node scripts/phase1-audit.test.js",
  "test:unit": "node src/example.test.js",
  "migrate:auth-platform:postgres": "node scripts/migrate-auth-platform-stores-to-postgres.js",
  "test:postgres-auth-platform-migration": "node --test scripts/migrate-auth-platform-stores-to-postgres.test.js"
};

test("accepts registered tests and the supported Node.js runtime", () => {
  const result = analyzePhase1Repository({
    testPaths: [
      "src/example.test.js",
      "scripts/phase1-audit.test.js"
    ],
    scripts: validScripts,
    engine: ">=22.13.0"
  });

  assert.equal(result.passed, true);
  assert.deepEqual(result.issues, []);
});

test("rejects test files that are not included in npm scripts", () => {
  const result = analyzePhase1Repository({
    testPaths: ["src/unregistered.test.js"],
    scripts: validScripts,
    engine: ">=22.13.0"
  });

  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes("Unregistered test file")));
});

test("rejects accidentally nested source and test paths", () => {
  const result = analyzePhase1Repository({
    testPaths: [
      "src/storage/src/duplicate.test.js",
      "test/storage/test/duplicate.test.js"
    ],
    scripts: validScripts,
    engine: ">=22.13.0"
  });

  assert.ok(result.issues.some(issue => issue.includes("Nested source path")));
  assert.ok(result.issues.some(issue => issue.includes("Nested test path")));
});

test("rejects a Node.js engine older than the supported runtime", () => {
  const result = analyzePhase1Repository({
    testPaths: [],
    scripts: validScripts,
    engine: ">=20.0.0"
  });

  assert.ok(result.issues.some(issue => issue.includes("Node.js engine")));
});

test("requires the full test command to execute the repository audit", () => {
  const result = analyzePhase1Repository({
    testPaths: [],
    scripts: { test: "node --test" },
    engine: ">=22.13.0"
  });

  assert.ok(result.issues.some(issue => issue.includes("full npm test command")));
});

test("requires CodeQL, database CI and trusted staging E2E coverage for the Stage 5 candidate", () => {
  const result = analyzePhase1Repository({
    testPaths: [],
    scripts: validScripts,
    engine: ">=22.13.0",
    workflows: {
      codeql: "push: branches: [fix/phase1-measured-recovery-slo]",
      databaseTests: "push: branches: [fix/phase1-measured-recovery-slo]\npull_request: branches: [fix/phase1-normalize-nested-module-paths, fix/phase1-measured-recovery-slo]\nstage5-authenticated-e2e:\nneeds: database-tests\nBALABASE_EXPECTED_COMMIT: ${{ github.sha }}",
      trustedStagingE2E: "head_branch == 'fix/phase1-measured-recovery-slo'"
    }
  });
  assert.equal(result.passed, true);
  assert.deepEqual(result.issues, []);
});

test("rejects missing Stage 5 workflow coverage", () => {
  const result = analyzePhase1Repository({
    testPaths: [],
    scripts: validScripts,
    engine: ">=22.13.0",
    workflows: {
      codeql: "push: branches: [main]",
      databaseTests: "push: branches: [main]",
      trustedStagingE2E: "head_branch == 'main'"
    }
  });
  assert.equal(result.passed, false);
  assert.ok(result.issues.some(issue => issue.includes("CodeQL")));
  assert.ok(result.issues.some(issue => issue.includes("Database CI")));
  assert.ok(result.issues.some(issue => issue.includes("Trusted staging E2E")));
});

test("requires the authentication/platform migration command and its test to point to real files", () => {
  const result = analyzePhase1Repository({
    testPaths: [],
    scripts: {
      ...validScripts,
      "migrate:auth-platform:postgres": "node scripts/missing-migration.js",
      "test:postgres-auth-platform-migration": "node --test scripts/missing-migration.test.js"
    },
    engine: ">=22.13.0"
  });
  assert.ok(result.issues.some(issue => issue.includes("migration command")));
  assert.ok(result.issues.some(issue => issue.includes("migration test")));
});

test("requires the Stage 5 authenticated E2E job to depend on database CI and pin the pushed SHA", () => {
  const result = analyzePhase1Repository({
    testPaths: [],
    scripts: validScripts,
    engine: ">=22.13.0",
    workflows: {
      codeql: "push: branches: [fix/phase1-measured-recovery-slo]",
      databaseTests: "push: branches: [fix/phase1-measured-recovery-slo]\npull_request: branches: [fix/phase1-normalize-nested-module-paths, fix/phase1-measured-recovery-slo]\nstage5-authenticated-e2e:\nneeds: database-tests\nBALABASE_EXPECTED_COMMIT: ${{ github.sha }}",
      trustedStagingE2E: "head_branch == 'fix/phase1-measured-recovery-slo'"
    }
  });
  assert.equal(result.passed, true);
  const unsafe = analyzePhase1Repository({
    testPaths: [],
    scripts: validScripts,
    engine: ">=22.13.0",
    workflows: {
      codeql: "push: branches: [fix/phase1-measured-recovery-slo]",
      databaseTests: "stage5-authenticated-e2e:\nBALABASE_EXPECTED_COMMIT: main",
      trustedStagingE2E: "head_branch == 'main'"
    }
  });
  assert.ok(unsafe.issues.some(issue => issue.includes("authenticated E2E")));
});
