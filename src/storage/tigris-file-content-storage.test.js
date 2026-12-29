import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { TigrisFileContentStorage } from "./tigris-file-content-storage.js";

const storedName = "123e4567-e89b-12d3-a456-426614174000.bin";
const bytes = Buffer.from("durable-file-content");

test("uploads, downloads, verifies, and deletes remote file bytes", async () => {
  const objects = new Map();
  const calls = [];
  const objectStorage = {
    async putObject(input) {
      calls.push(["put", input.key]);
      objects.set(input.key, Buffer.from(input.body));
      return { success: true, key: input.key, sizeBytes: input.body.length,
        sha256: createHash("sha256").update(input.body).digest("hex") };
    },
    async getObject({ key }) {
      calls.push(["get", key]);
      const body = objects.get(key);
      return { body, sizeBytes: body.length,
        sha256: createHash("sha256").update(body).digest("hex") };
    },
    async deleteObject({ key }) {
      calls.push(["delete", key]);
      objects.delete(key);
      return { success: true, key };
    }
  };
  const storage = new TigrisFileContentStorage({ objectStorage, prefix: "balabase/files" });
  const uploaded = await storage.putObject({ storedName, body: bytes, contentType: "text/plain" });
  assert.equal(uploaded.key, "balabase/files/" + storedName);
  assert.equal(uploaded.verified, true);
  assert.equal(uploaded.verification, "remote_read_after_write_sha256");
  assert.deepEqual(await storage.getObject({ storedName }), bytes);
  assert.equal((await storage.deleteObject({ storedName })).success, true);
  assert.deepEqual(calls.map(call => call[0]), ["put", "get", "get", "delete"]);
});

test("rejects unsafe stored names and prefixes before remote calls", async () => {
  let calls = 0;
  const objectStorage = {
    async putObject() { calls++; return {}; },
    async getObject() { calls++; return {}; },
    async deleteObject() { calls++; return {}; }
  };
  const storage = new TigrisFileContentStorage({ objectStorage });
  await assert.rejects(storage.getObject({ storedName: "../secret" }), /Invalid internal/);
  assert.throws(() => new TigrisFileContentStorage({ objectStorage, prefix: "../escape" }), /safe remote/);
  assert.equal(calls, 0);
});

test("rejects corrupted remote content", async () => {
  const storage = new TigrisFileContentStorage({
    objectStorage: {
      async putObject() { return {}; },
      async getObject() { return { body: Buffer.from("changed"), sizeBytes: 7, sha256: "0".repeat(64) }; },
      async deleteObject() { return {}; }
    }
  });
  await assert.rejects(storage.getObject({ storedName }), /SHA-256/);
});

test("rejects upload acknowledgements that do not match the uploaded bytes", async () => {
  const storage = new TigrisFileContentStorage({
    objectStorage: {
      async putObject({ key }) { return { success: true, key, sizeBytes: 1, sha256: "0".repeat(64) }; },
      async getObject() { return {}; },
      async deleteObject() { return {}; }
    }
  });
  await assert.rejects(storage.putObject({ storedName, body: bytes }), /acknowledgement/);
});


test("deletes an unverified remote upload before rejecting it", async () => {
  const deleted = [];
  const storage = new TigrisFileContentStorage({
    objectStorage: {
      async putObject({ key, body }) {
        return { success: true, key, sizeBytes: body.length,
          sha256: createHash("sha256").update(body).digest("hex") };
      },
      async getObject({ key }) {
        return { body: Buffer.from("different bytes"), sizeBytes: 15,
          sha256: createHash("sha256").update("different bytes").digest("hex") };
      },
      async deleteObject({ key }) { deleted.push(key); return { success: true, key }; }
    }
  });
  await assert.rejects(
    storage.putObject({ storedName, body: bytes }),
    /could not be durably verified/
  );
  assert.deepEqual(deleted, ["file-content/" + storedName]);
});
