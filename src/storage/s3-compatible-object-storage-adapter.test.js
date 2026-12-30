import test from "node:test";
import assert from "node:assert/strict";
import { S3CompatibleObjectStorageAdapter } from "./s3-compatible-object-storage-adapter.js";

class Command { constructor(input) { this.input = input; } }
const commands = {
  PutObjectCommand: class PutObjectCommand extends Command {},
  GetObjectCommand: class GetObjectCommand extends Command {},
  HeadObjectCommand: class HeadObjectCommand extends Command {},
  DeleteObjectCommand: class DeleteObjectCommand extends Command {},
  ListObjectsV2Command: class ListObjectsV2Command extends Command {}
};
const calls = [];
let objects = new Map();
let corruptRead = false;
const client = {
  async send(command) {
    calls.push(command);
    const name = command.constructor.name;
    const input = command.input;
    if (name === "PutObjectCommand") {
      if (input.IfNoneMatch === "*" && objects.has(input.Key)) {
        throw Object.assign(new Error("exists"), { $metadata: { httpStatusCode: 412 } });
      }
      objects.set(input.Key, Buffer.from(input.Body));
      return {};
    }
    if (name === "GetObjectCommand") {
      const body = objects.get(input.Key);
      if (!body) throw Object.assign(new Error("missing"), { $metadata: { httpStatusCode: 404 } });
      const { createHash } = await import("node:crypto");
      const checksum = createHash("sha256").update(body).digest("base64");
      return { Body: corruptRead ? Buffer.from("tampered") : body, ChecksumSHA256: checksum };
    }
    if (name === "HeadObjectCommand") {
      const body = objects.get(input.Key);
      if (!body) throw Object.assign(new Error("missing"), { $metadata: { httpStatusCode: 404 } });
      const { createHash } = await import("node:crypto");
      return { ContentLength: body.length, LastModified: new Date(1000), ChecksumSHA256: createHash("sha256").update(body).digest("base64") };
    }
    if (name === "DeleteObjectCommand") { objects.delete(input.Key); return {}; }
    if (name === "ListObjectsV2Command") {
      const items = [...objects.entries()].filter(([key]) => key.startsWith(input.Prefix || "")).map(([Key, body]) => ({ Key, Size: body.length }));
      return { Contents: items, IsTruncated: false };
    }
    throw new Error("unexpected command");
  }
};
const adapter = new S3CompatibleObjectStorageAdapter({
  client, commands, bucket: "balabase-test-bucket", prefix: "tenant-a",
  capabilities: { versionedObjects: true }
});

test("writes and reads project-prefixed objects with SHA-256 integrity", async () => {
  const written = await adapter.putObject({ key: "backups/db.sqlite", body: Buffer.from("database"), ifAbsent: true });
  assert.equal(written.size, 8);
  assert.match(written.checksumSha256, /^[a-f0-9]{64}$/);
  const read = await adapter.getObject({ key: "backups/db.sqlite" });
  assert.equal(read.body.toString(), "database");
  assert.equal(read.checksumSha256, written.checksumSha256);
  assert.equal(calls[0].input.IfNoneMatch, "*");
});

test("rejects conditional overwrite and returns missing objects safely", async () => {
  await assert.rejects(() => adapter.putObject({ key: "backups/db.sqlite", body: Buffer.from("other"), ifAbsent: true }), { code: "OBJECT_ALREADY_EXISTS" });
  assert.equal(await adapter.getObject({ key: "missing.sqlite" }), null);
  assert.equal(await adapter.headObject({ key: "missing.sqlite" }), null);
});

test("rejects remote objects whose returned checksum does not match the bytes", async () => {
  corruptRead = true;
  await assert.rejects(
    () => adapter.getObject({ key: "backups/db.sqlite" }),
    { code: "OBJECT_CHECKSUM_MISMATCH" }
  );
  corruptRead = false;
});

test("lists within configured prefix and deletes objects", async () => {
  const list = await adapter.listObjects({ prefix: "backups/", limit: 10 });
  assert.equal(list.length, 1);
  assert.equal(list[0].key, "backups/db.sqlite");
  await adapter.deleteObject({ key: "backups/db.sqlite" });
  assert.equal(await adapter.getObject({ key: "backups/db.sqlite" }), null);
  assert.deepEqual(await adapter.listObjects({ limit: 10 }), []);
});

test("validates bucket, key, content and connection", async () => {
  assert.throws(() => new S3CompatibleObjectStorageAdapter({ client, commands, bucket: "BadBucket" }), TypeError);
  await assert.rejects(() => adapter.putObject({ key: "../escape", body: Buffer.from("x") }), { code: "INVALID_OBJECT_KEY" });
  assert.equal((await adapter.checkConnection()).connected, true);
});
