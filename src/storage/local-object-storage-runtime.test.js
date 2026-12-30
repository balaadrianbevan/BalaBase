import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalObjectStorageRuntime } from "./local-object-storage-runtime.js";

test("creates a validated local object storage runtime with idempotent lifecycle", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-object-runtime-"));
  const runtime = createLocalObjectStorageRuntime({ directory });
  try {
    assert.equal(runtime.descriptor.name, "BalaBase Local Object Storage");
    assert.equal((await runtime.checkConnection()).connected, true);
    assert.equal(await runtime.close(), true);
    assert.equal(await runtime.close(), false);
    assert.equal((await runtime.checkConnection()).connected, false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
