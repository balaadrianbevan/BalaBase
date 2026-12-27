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

export function analyzePhase1Repository({ testPaths, scripts, engine }) {
  const issues = [];
  const scriptText = Object.values(scripts).join("\\n");

  for (const path of testPaths) {
    if (!scriptText.includes(path)) {
      issues.push(`Unregistered test file: ${path}`);
    }

    if (/(^|\\/)src\\/[^/]+\\/src\\//.test(path)) {
      issues.push(`Nested source path requires review: ${path}`);
    }

    if (/(^|\\/)test\\/[^/]+\\/test\\//.test(path)) {
      issues.push(`Nested test path requires review: ${path}`);
    }
  }

  const nodeVersion = typeof engine === "string"
    ? engine.match(/>=\\s*(\\d+)\\.(\\d+)\\.(\\d+)/)
    : null;

  if (
    !nodeVersion ||
    Number(nodeVersion[1]) < 22 ||
    (Number(nodeVersion[1]) === 22 && Number(nodeVersion[2]) < 13)
  ) {
    issues.push("Node.js engine must require version 22.13.0 or newer.");
  }

  if (!String(scripts.test || "").includes("npm run audit:phase1")) {
    issues.push("The full npm test command must run the Phase 1 repository audit.");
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

  return analyzePhase1Repository({
    testPaths,
    scripts: packageJson.scripts || {},
    engine: packageJson.engines?.node
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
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
