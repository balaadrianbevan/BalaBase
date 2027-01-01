import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { BalaBaseFileStorage } from "./file-storage.js";
import { createTigrisFileContentRuntime } from "./tigris-file-content-runtime.js";

const env = {
  BALABASE_FILE_STORAGE_PROVIDER: "tigris",
  BALABASE_TIGRIS_ENDPOINT: "https://t3.storage.dev",
  BALABASE_TIGRIS_BUCKET: "balabase-phase1-backups",
  BALABASE_TIGRIS_ACCESS_KEY_ID: "test-access-key",
  BALABASE_TIGRIS_SECRET_ACCESS_KEY: "test-secret-key"
};

function memoryAdapter() {
  const objects = new Map();
  return {
    objects,
    async putObject({ key, body, ifAbsent }) {
      if (ifAbsent && objects.has(key)) throw Object.assign(new Error("exists"), { code: "OBJECT_ALREADY_EXISTS" });
      objects.set(key, Buffer.from(body));
      return { key, size: body.length, checksumSha256: createHash("sha256").update(body).digest("hex") };
    },
    async getObject({ key }) {
      return objects.has(key) ? { key, body: Buffer.from(objects.get(key)), checksumSha256: createHash("sha256").update(objects.get(key)).digest("hex") } : null;
    },
    async deleteObject({ key }) { const deleted = objects.delete(key); return { key, deleted }; },
    async checkConnection() { return { connected: true }; }
  };
}

test("keeps local filesystem as the default and requires complete configuration for remote mode", () => {
  const local = createTigrisFileContentRuntime({ env: {} });
  assert.equal(local.provider, "local-filesystem");
  assert.equal(local.contentStore, null);
  assert.throws(() => createTigrisFileContentRuntime({
    env: { BALABASE_FILE_STORAGE_PROVIDER: "tigris" }
  }), /BALABASE_TIGRIS_ENDPOINT is required/);
  assert.throws(() => createTigrisFileContentRuntime({
    env: { ...env, BALABASE_TIGRIS_ENDPOINT: "http://insecure.example" }
  }), /clean HTTPS URL/);
  assert.throws(() => createTigrisFileContentRuntime({
    env: { ...env, BALABASE_FILE_STORAGE_PROVIDER: "unknown" }
  }), /must be local, tigris/);
});

test("maps remote object operations into BalaBase file storage and verifies remote bytes on download", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-file-content-"));
  const adapter = memoryAdapter();
  let adapterOptions;
  const runtime = createTigrisFileContentRuntime({
    env,
    adapterFactory(options) { adapterOptions = options; return adapter; }
  });
  const storage = new BalaBaseFileStorage({
    databasePath: join(root, "files.sqlite"),
    storagePath: join(root, "local-mirror"),
    contentStore: runtime.contentStore
  });
  try {
    assert.equal(runtime.provider, "tigris");
    assert.equal(adapterOptions.bucket, env.BALABASE_TIGRIS_BUCKET);
    assert.equal(adapterOptions.prefix, "balabase/file-objects");
    const bytes = Buffer.from("authoritative remote file bytes");
    const uploaded = await storage.upload({
      ownerId: "owner-1", projectId: "project-1", filename: "remote.txt",
      contentType: "text/plain", data: bytes
    });
    assert.equal(adapter.objects.size, 1);
    const storedName = storage.database.prepare("SELECT stored_name FROM stored_files WHERE id = ?").get(uploaded.id).stored_name;
    assert.ok(adapter.objects.has(storedName));
    writeFileSync(storage.getStoredPath(storedName), Buffer.from("incorrect local mirror"));
    const downloaded = await storage.download("owner-1", "project-1", uploaded.id);
    assert.deepEqual(downloaded.data, bytes);
    assert.deepEqual(await storage.checkConnection().then(result => result.content), {
      connected: true, provider: "tigris", bucket: env.BALABASE_TIGRIS_BUCKET
    });
    assert.equal((await storage.deleteFile("owner-1", "project-1", uploaded.id)).success, true);
    assert.equal(adapter.objects.size, 0);
  } finally {
    storage.close();
    await runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails file downloads closed when remote object content is missing", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-file-content-missing-"));
  const adapter = memoryAdapter();
  const runtime = createTigrisFileContentRuntime({ env, adapterFactory: () => adapter });
  const storage = new BalaBaseFileStorage({
    databasePath: join(root, "files.sqlite"),
    storagePath: join(root, "local-mirror"),
    contentStore: runtime.contentStore
  });
  try {
    const uploaded = await storage.upload({
      ownerId: "owner-1", projectId: "project-1", filename: "remote.txt",
      contentType: "text/plain", data: Buffer.from("remote")
    });
    const storedName = storage.database.prepare("SELECT stored_name FROM stored_files WHERE id = ?").get(uploaded.id).stored_name;
    adapter.objects.delete(storedName);
    rmSync(storage.getStoredPath(storedName), { force: true });
    await assert.rejects(() => storage.download("owner-1", "project-1", uploaded.id), error => error.code === "ENOENT");
  } finally {
    storage.close();
    await runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("removes an object when remote read-after-write integrity verification fails", async () => {
  const adapter = memoryAdapter();
  adapter.getObject = async ({ key }) => ({ key, body: Buffer.from("tampered"), checksumSha256: createHash("sha256").update("tampered").digest("hex") });
  const runtime = createTigrisFileContentRuntime({ env, adapterFactory: () => adapter });
  try {
    await assert.rejects(() => runtime.contentStore.putObject({
      storedName: "a1b2c3d4-e5f6-4789-8123-456789abcdef.bin",
      body: Buffer.from("original"), contentType: "text/plain"
    }), error => error.code === "FILE_CONTENT_READBACK_FAILED");
    assert.equal(adapter.objects.size, 0);
  } finally {
    await runtime.close();
  }
});


test("lazily migrates existing local-only files to remote storage without losing access", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-file-backfill-"));
  const databasePath = join(root, "files.sqlite");
  const storagePath = join(root, "local-mirror");
  const local = new BalaBaseFileStorage({ databasePath, storagePath });
  const bytes = Buffer.from("pre-existing local file");
  let uploaded;
  try {
    uploaded = await local.upload({
      ownerId: "owner-1", projectId: "project-1", filename: "legacy.txt",
      contentType: "text/plain", data: bytes
    });
  } finally {
    local.close();
  }
  const adapter = memoryAdapter();
  const runtime = createTigrisFileContentRuntime({ env, adapterFactory: () => adapter });
  const remote = new BalaBaseFileStorage({ databasePath, storagePath, contentStore: runtime.contentStore });
  try {
    const storedName = remote.database.prepare("SELECT stored_name FROM stored_files WHERE id = ?").get(uploaded.id).stored_name;
    assert.equal(adapter.objects.has(storedName), false);
    const concurrentReads = await Promise.all([
      remote.download("owner-1", "project-1", uploaded.id),
      remote.download("owner-1", "project-1", uploaded.id)
    ]);
    assert.deepEqual(concurrentReads[0].data, bytes);
    assert.deepEqual(concurrentReads[1].data, bytes);
    assert.equal(adapter.objects.has(storedName), true);
    rmSync(remote.getStoredPath(storedName), { force: true });
    const remoteOnlyRead = await remote.download("owner-1", "project-1", uploaded.id);
    assert.deepEqual(remoteOnlyRead.data, bytes);
  } finally {
    remote.close();
    await runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});
