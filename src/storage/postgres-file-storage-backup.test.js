import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PostgresFileStorageBackupService } from "./postgres-file-storage-backup.js";

const bytes = Buffer.from(JSON.stringify({ snapshot: "immutable" }));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const snapshot = {
  success: true,
  snapshotId: "0123456789abcdef",
  bytes,
  sha256,
  sizeBytes: bytes.length
};

function createService({ putObject, getObject }) {
  const calls = [];
  const objectStorage = {
    async putObject(input) { calls.push(input); return putObject(input); },
    async getObject(input) { return getObject(input); }
  };
  const service = new PostgresFileStorageBackupService({
    pool: { query: async () => ({ rows: [] }), connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) },
    objectStorage
  });
  return { service, calls };
}

test("uploads PostgreSQL recovery snapshots with create-only semantics", async () => {
  const { service, calls } = createService({
    putObject: async () => ({ etag: "new" }),
    getObject: async () => ({ body: bytes, sha256 })
  });
  const result = await service.uploadSnapshot({ snapshot });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ifAbsent, true);
  assert.equal(result.verified, true);
  assert.equal(result.sha256, sha256);
});

test("accepts an existing snapshot only when its bytes exactly match", async () => {
  const { service, calls } = createService({
    putObject: async () => { const error = new Error("already exists"); error.code = "OBJECT_ALREADY_EXISTS"; throw error; },
    getObject: async () => ({ body: bytes, sha256 })
  });
  const result = await service.uploadSnapshot({ snapshot });
  assert.equal(calls[0].ifAbsent, true);
  assert.equal(result.verified, true);
});

test("rejects a conflicting existing snapshot without replacing it", async () => {
  const conflicting = Buffer.from("different recovery data");
  const conflictingSha = createHash("sha256").update(conflicting).digest("hex");
  const { service, calls } = createService({
    putObject: async () => { const error = new Error("already exists"); error.code = "OBJECT_ALREADY_EXISTS"; throw error; },
    getObject: async () => ({ body: conflicting, sha256: conflictingSha })
  });
  await assert.rejects(service.uploadSnapshot({ snapshot }), /already exists/);
  assert.equal(calls[0].ifAbsent, true);
});
