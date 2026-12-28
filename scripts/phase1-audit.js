import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import process from "node:process";

function collectTestFiles(directory, root, output = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);

    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      collectTestFiles(absolutePath, root, output);
    } else if (entry.isFile() && entry.name.endsWith(".test.js")) {
      output.push(relative(root, absolutePath).split("\\").join("/"));
    }
  }

  return output;
}

function containsRepeatedDirectory(path, directoryName) {
  const segments = path.split("/");
  const first = segments.indexOf(directoryName);

  return first !== -1 &&
    segments.slice(first + 1).includes(directoryName);
}

export function analyzePhase1Repository({ testPaths, scripts, engine, workflows }) {
  const issues = [];
  const scriptText = Object.values(scripts).join(" ");

  for (const path of testPaths) {
    if (!scriptText.includes(path)) {
      issues.push(`Unregistered test file: ${path}`);
    }

    if (containsRepeatedDirectory(path, "src")) {
      issues.push(`Nested source path requires review: ${path}`);
    }

    if (containsRepeatedDirectory(path, "test")) {
      issues.push(`Nested test path requires review: ${path}`);
    }
  }

  const versionText = typeof engine === "string" && engine.startsWith(">=")
    ? engine.slice(2).trim()
    : "";
  const version = versionText.split(".").map(Number);
  const supported =
    version.length >= 3 &&
    version.every(Number.isFinite) &&
    (version[0] > 22 ||
      (version[0] === 22 && version[1] >= 13));

  if (!supported) {
    issues.push("Node.js engine must require version 22.13.0 or newer.");
  }

  if (!String(scripts.test || "").includes("npm run audit:phase1")) {
    issues.push("The full npm test command must run the Phase 1 repository audit.");
  }

  const migrationCommand = String(scripts["migrate:auth-platform:postgres"] || "");
  const migrationTestCommand = String(scripts["test:postgres-auth-platform-migration"] || "");
  if (!migrationCommand.includes("scripts/migrate-auth-platform-stores-to-postgres.js")) {
    issues.push("The authentication/platform migration command must point to its existing script.");
  }
  if (!migrationTestCommand.includes("scripts/migrate-auth-platform-stores-to-postgres.test.js")) {
    issues.push("The PostgreSQL authentication/platform migration test must be registered.");
  }

  if (workflows) {
    const candidateBranch = "fix/phase1-measured-recovery-slo";
    const stagingBaseBranch = "fix/phase1-normalize-nested-module-paths";
    if (!String(workflows.codeql || "").includes(candidateBranch)) {
      issues.push("CodeQL must analyze pushes from the Stage 5 candidate branch.");
    }
    if (
      !String(workflows.databaseTests || "").includes(candidateBranch) ||
      !String(workflows.databaseTests || "").includes(stagingBaseBranch)
    ) {
      issues.push("Database CI must cover the Stage 5 candidate and its staging PR base.");
    }
    if (!String(workflows.trustedStagingE2E || "").includes(candidateBranch)) {
      issues.push("Trusted staging E2E must evaluate the Stage 5 candidate after database CI.");
    }
    if (
      !String(workflows.databaseTests || "").includes("stage5-authenticated-e2e:") ||
      !String(workflows.databaseTests || "").includes("needs: database-tests") ||
      !String(workflows.databaseTests || "").includes("BALABASE_EXPECTED_COMMIT: ${{ github.sha }}")
    ) {
      issues.push("Stage 5 authenticated E2E must run after database CI with the exact pushed candidate SHA.");
    }
  }

  return {
    passed: issues.length === 0,
    testFileCount: testPaths.length,
    issues
  };
}

export function auditPhase1Repository(rootDirectory = process.cwd()) {
  const root = resolve(rootDirectory);
  const packageJson = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8")
  );

  const testPaths = [];

  for (const directory of ["src", "test", "scripts"]) {
    const absoluteDirectory = join(root, directory);

    try {
      collectTestFiles(absoluteDirectory, root, testPaths);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  const readWorkflow = path => {
    try {
      return readFileSync(join(root, path), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return "";
      throw error;
    }
  };

  return analyzePhase1Repository({
    testPaths,
    scripts: packageJson.scripts || {},
    engine: packageJson.engines?.node,
    workflows: {
      codeql: readWorkflow(".github/workflows/codeql.yml"),
      databaseTests: readWorkflow(".github/workflows/database-tests.yml"),
      trustedStagingE2E: readWorkflow(".github/workflows/trusted-staging-e2e.yml")
    }
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)
) {
  const result = auditPhase1Repository();

  for (const issue of result.issues) {
    console.error(`FAIL: ${issue}`);
  }

  if (!result.passed) {
    console.error(`Phase 1 repository audit failed with ${result.issues.length} issue(s).`);
    process.exitCode = 1;
  } else {
    console.log(`Phase 1 repository audit passed: ${result.testFileCount} test files are registered; no known nested-path patterns were found.`);
  }
}
