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

export function analyzePhase1Repository({ testPaths, scripts, engine }) {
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
