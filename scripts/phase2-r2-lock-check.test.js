import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./phase2-r2-lock-check.js", import.meta.url));

test("R2 lock CLI reports pending without credentials and never fails informational mode", () => {
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /"status": "pending"/);
});

test("R2 lock CLI strict mode fails closed when verification is pending", () => {
  const result = spawnSync(process.execPath, [script, "--strict"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(result.status, 1);
});
