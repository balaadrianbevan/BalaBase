import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverTestFiles, executeTestFiles } from "./run-all-tests.js";

test("discovers nested test files in stable order", () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-test-discovery-"));
  try {
    mkdirSync(join(root, "src", "nested"), { recursive: true });
    mkdirSync(join(root, "test"), { recursive: true });
    mkdirSync(join(root, "src", "legacy-module.js"), { recursive: true });
    mkdirSync(join(root, "src", "nested", "src", "fixtures"), { recursive: true });
    writeFileSync(join(root, "src", "z.test.js"), "");
    writeFileSync(join(root, "src", "nested", "a.test.js"), "");
    writeFileSync(join(root, "test", "ignored.js"), "");
    writeFileSync(join(root, "src", "legacy-module.js", "hidden.test.js"), "");
    writeFileSync(join(root, "src", "nested", "src", "fixtures", "hidden.test.js"), "");
    assert.deepEqual(discoverTestFiles(root), [
      "src/nested/a.test.js",
      "src/z.test.js"
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("executes test files sequentially and records failures", () => {
  const calls = [];
  const spawn = (_command, args) => {
    calls.push(args[0]);
    return { status: args[0] === "bad.test.js" ? 1 : 0 };
  };
  const result = executeTestFiles(["good.test.js", "bad.test.js"], {
    root: "/repo",
    spawn,
    environment: {}
  });
  assert.deepEqual(calls, ["bad.test.js", "good.test.js"]);
  assert.equal(result.total, 2);
  assert.equal(result.passed, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.failures[0].file, "bad.test.js");
});

test("rejects invalid test file input", () => {
  assert.throws(() => executeTestFiles(["not-a-test.js"]), TypeError);
});
