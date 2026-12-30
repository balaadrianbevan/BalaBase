import test from "node:test";
import assert from "node:assert/strict";
import { validateFunctionManifest } from "./function-manifest-policy.js";

test("normalizes a valid bounded function manifest", () => {
  assert.deepEqual(validateFunctionManifest({
    name: "thumbnailer",
    runtime: "nodejs22",
    entrypoint: "src/index.mjs"
  }), {
    name: "thumbnailer",
    runtime: "nodejs22",
    entrypoint: "src/index.mjs",
    timeoutMs: 1000,
    memoryMiB: 128,
    maxConcurrency: 1
  });
});

test("rejects unknown fields, path traversal and excessive resources", () => {
  const base = { name: "thumbnailer", runtime: "nodejs22", entrypoint: "src/index.mjs" };
  assert.throws(() => validateFunctionManifest({ ...base, command: "node" }), /unsupported fields/);
  assert.throws(() => validateFunctionManifest({ ...base, entrypoint: "../index.mjs" }), /entrypoint/);
  assert.throws(() => validateFunctionManifest({ ...base, timeoutMs: 60000 }), /resource limits/);
});

test("rejects non-plain objects and symbol-keyed manifest fields", () => {
  const base = { name: "thumbnailer", runtime: "nodejs22", entrypoint: "src/index.mjs" };
  assert.throws(() => validateFunctionManifest(Object.assign(Object.create({ inherited: true }), base)), /plain function manifest/);
  const withSymbol = { ...base, [Symbol("hidden")]: true };
  assert.throws(() => validateFunctionManifest(withSymbol), /unsupported fields/);
});
