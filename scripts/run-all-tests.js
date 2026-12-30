import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";

const TEST_ROOTS = Object.freeze(["src", "test", "scripts"]);

export function discoverTestFiles(root = process.cwd()) {
  const files = [];
  function visit(directory) {
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); }
    catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const fullPath = join(directory, entry.name);
      // Test-named directories are fixtures, not executable test files.
      if (entry.isDirectory()) {
        const relativeParts = relative(root, fullPath).split(/[\\/]/);
        const nestedSourceTree = relativeParts.length > 1 &&
          (entry.name === "src" || entry.name === "test");
        // Legacy fixtures may be stored in directories whose names end in .js;
        // never descend into those pseudo-file directories as test roots.
        if (!nestedSourceTree && !entry.name.endsWith(".js")) visit(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".test.js")) {
        files.push(relative(root, fullPath));
      }
    }
  }
  for (const name of TEST_ROOTS) visit(resolve(root, name));
  return [...new Set(files)].sort();
}

export function executeTestFiles(files, {
  root = process.cwd(),
  spawn = spawnSync,
  environment = process.env
} = {}) {
  if (!Array.isArray(files) || files.some(file =>
    typeof file !== "string" || !file.endsWith(".test.js")
  )) {
    throw new TypeError("A list of JavaScript test file paths is required.");
  }
  const failures = [];
  for (const file of [...files].sort()) {
    process.stdout.write(`\n=== BalaBase test: ${file} ===\n`);
    const result = spawn(process.execPath, [file], {
      cwd: root,
      env: environment,
      stdio: "inherit"
    });
    if (result.error || result.status !== 0) {
      failures.push({
        file,
        status: result.status ?? null,
        signal: result.signal ?? null,
        error: result.error?.message ?? null
      });
    }
  }
  return Object.freeze({
    total: files.length,
    passed: files.length - failures.length,
    failed: failures.length,
    failures: Object.freeze(failures)
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const files = discoverTestFiles();
  if (files.length === 0) {
    process.stderr.write("No BalaBase test files were discovered.\n");
    process.exitCode = 1;
  } else {
    const result = executeTestFiles(files);
    process.stdout.write(
      `\nBalaBase discovered test summary: ${result.passed}/${result.total} files passed; ${result.failed} failed.\n`
    );
    if (result.failed) {
      for (const failure of result.failures) {
        process.stderr.write(`FAILED: ${failure.file}\n`);
      }
      process.exitCode = 1;
    }
  }
}
