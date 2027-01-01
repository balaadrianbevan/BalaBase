import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/remote-tigris-restore-drill.yml", import.meta.url), "utf8");

test("remote Tigris restore drill runs against the exact current main branch", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /push:\s*branches:\s*- main/);
  assert.match(workflow, /ref: main/);
  assert.doesNotMatch(workflow, /fix\/phase1-normalize-nested-module-paths/);
});

test("remote restore drill is read-only against Tigris and isolated to the CI runner", () => {
  assert.match(workflow, /permissions:\s*contents: read/);
  assert.match(workflow, /BALABASE_RESTORE_TIGRIS_ACCESS_KEY_ID:\s*\$\{\{ secrets\.BALABASE_RESTORE_TIGRIS_ACCESS_KEY_ID \}\}/);
  assert.match(workflow, /BALABASE_RESTORE_TIGRIS_SECRET_ACCESS_KEY:\s*\$\{\{ secrets\.BALABASE_RESTORE_TIGRIS_SECRET_ACCESS_KEY \}\}/);
  assert.match(workflow, /node scripts\/remote-tigris-restore-drill\.js/);
});
