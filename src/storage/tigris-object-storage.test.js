import test from "node:test";
import assert from "node:assert/strict";
import { TigrisObjectStorage, TigrisObjectStorageError } from "./tigris-object-storage.js";

const config = {
  endpoint: "https://t3.storage.dev",
  region: "auto",
  bucket: "balabase-phase1-backups",
  accessKeyId: "TESTACCESSKEY",
  secretAccessKey: "test-secret-only"
};

test("signs and uploads objects using S3 Signature Version 4", async () => {
  let request;
  const storage = new TigrisObjectStorage({
    ...config,
    clock: () => new Date("2026-12-27T10:20:30.000Z"),
    fetch: async (url, options) => {
      request = { url: String(url), ...options };
      return new Response("", { status: 200 });
    }
  });
  const result = await storage.putObject({ key: "database/core/test.sqlite", body: Buffer.from("synthetic-backup") });
  assert.equal(result.success, true);
  assert.match(request.headers.authorization, /^AWS4-HMAC-SHA256 Credential=TESTACCESSKEY\//);
  assert.match(request.headers.authorization, /SignedHeaders=/);
  assert.equal(request.method, "PUT");
  assert.match(request.url, /balabase-phase1-backups\/database\/core\/test.sqlite$/);
});

test("downloads objects and calculates a SHA-256 digest", async () => {
  const storage = new TigrisObjectStorage({
    ...config,
    fetch: async () => new Response("synthetic-backup", { status: 200 })
  });
  const result = await storage.getObject({ key: "database/test.sqlite" });
  assert.equal(result.body.toString(), "synthetic-backup");
  assert.equal(result.sizeBytes, 16);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test("fails closed when Tigris is selected but credentials are missing", () => {
  assert.throws(() => TigrisObjectStorage.fromEnvironment({
    BALABASE_BACKUP_STORAGE_PROVIDER: "tigris",
    BALABASE_TIGRIS_BUCKET: config.bucket,
    BALABASE_TIGRIS_ACCESS_KEY_ID: config.accessKeyId
  }), /secret access key is required/i);
});

test("keeps local backup mode when Tigris is not selected", () => {
  assert.equal(TigrisObjectStorage.fromEnvironment({ BALABASE_BACKUP_STORAGE_PROVIDER: "local" }), null);
});

test("rejects unsafe object keys and non-HTTPS endpoints", () => {
  const storage = new TigrisObjectStorage(config);
  assert.throws(() => storage.objectUrl("../private"), /relative path/);
  assert.throws(() => new TigrisObjectStorage({ ...config, endpoint: "http://example.com" }), /HTTPS/);
});

test("reports remote HTTP failures without exposing credentials", async () => {
  const storage = new TigrisObjectStorage({ ...config, fetch: async () => new Response("", { status: 403 }) });
  await assert.rejects(storage.putObject({ key: "test.bin", body: "x" }), error => {
    assert.ok(error instanceof TigrisObjectStorageError);
    assert.equal(error.status, 403);
    assert.doesNotMatch(error.message, /test-secret-only|TESTACCESSKEY/);
    return true;
  });
});
