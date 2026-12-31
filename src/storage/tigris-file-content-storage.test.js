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
    },
    async listObjects({ prefix, maxKeys }) {
      calls.push(["list", prefix, maxKeys]);
      return { objects: [], isTruncated: false, nextContinuationToken: null };
    }
  };
  const storage = new TigrisFileContentStorage({ objectStorage, prefix: "balabase/files" });
  const uploaded = await storage.putObject({ storedName, body: bytes, contentType: "text/plain" });
  assert.equal(uploaded.key, "balabase/files/" + storedName);
  assert.deepEqual(await storage.getObject({ storedName }), bytes);
  assert.equal((await storage.deleteObject({ storedName })).success, true);
  assert.deepEqual(calls.map(call => call[0]), ["put", "get", "delete"]);
  const health = await storage.checkConnection();
  assert.equal(health.connected, true);
  assert.equal(health.verification, "authenticated-list-probe-and-per-object-sha256");
  assert.deepEqual(calls.at(-1), ["list", "balabase/files/", 1]);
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


test("reports remote storage unavailable when the authenticated probe fails", async () => {
  const storage = new TigrisFileContentStorage({
    objectStorage: {
      async putObject() { return {}; },
      async getObject() { return {}; },
      async deleteObject() { return {}; },
      async listObjects() {
        const error = new Error("private provider response");
        error.code = "TIGRIS_AUTHORIZATION_ERROR";
        throw error;
      }
    }
  });
  const health = await storage.checkConnection();
  assert.equal(health.connected, false);
  assert.equal(health.reason, "TIGRIS_AUTHORIZATION_ERROR");
  assert.equal(JSON.stringify(health).includes("private provider response"), false);
});

test("fails closed when remote storage has no health-probe capability", async () => {
  const storage = new TigrisFileContentStorage({
    objectStorage: {
      async putObject() { return {}; },
      async getObject() { return {}; },
      async deleteObject() { return {}; }
    }
  });
  const health = await storage.checkConnection();
  assert.equal(health.connected, false);
  assert.equal(health.reason, "remote-list-probe-unavailable");
});
