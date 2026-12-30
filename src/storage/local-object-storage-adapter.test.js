import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalObjectStorageAdapter } from "./local-object-storage-adapter.js";

test("stores, reads, describes, lists and deletes objects", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-object-store-"));
  const store = new LocalObjectStorageAdapter({ directory });
  try {
    const body = Buffer.from("BalaBase object data");
    const put = await store.putObject({ key: "projects/p1/file.bin", body });
    assert.equal(put.size, body.length);
    assert.equal((await store.getObject({ key: "projects/p1/file.bin" })).body.toString(), body.toString());
    assert.equal((await store.headObject({ key: "projects/p1/file.bin" })).checksumSha256, put.checksumSha256);
    assert.deepEqual(await store.listObjects({ prefix: "projects/p1" }), [{ key: "projects/p1/file.bin", size: body.length }]);
    assert.deepEqual(await store.deleteObject({ key: "projects/p1/file.bin" }), { deleted: true, key: "projects/p1/file.bin" });
    assert.equal(await store.getObject({ key: "projects/p1/file.bin" }), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("rejects unsafe keys and supports conditional create", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-object-store-"));
  const store = new LocalObjectStorageAdapter({ directory });
  try {
    await assert.rejects(store.putObject({ key: "../escape", body: Buffer.from("x") }), { code: "INVALID_OBJECT_KEY" });
    await store.putObject({ key: "immutable/name", body: Buffer.from("first"), ifAbsent: true });
    await assert.rejects(store.putObject({ key: "immutable/name", body: Buffer.from("second"), ifAbsent: true }), { code: "OBJECT_ALREADY_EXISTS" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("does not follow a symlinked object directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "balabase-object-root-"));
  const outside = await mkdtemp(join(tmpdir(), "balabase-object-outside-"));
  const store = new LocalObjectStorageAdapter({ directory: root });
  try {
    await store.ready;
    await symlink(outside, join(root, "linked"), "dir");
    await assert.rejects(store.putObject({ key: "linked/escape", body: Buffer.from("x") }));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("does not follow symlinked object files when reading or describing objects", async () => {
  const root = await mkdtemp(join(tmpdir(), "balabase-object-symlink-root-"));
  const outside = await mkdtemp(join(tmpdir(), "balabase-object-symlink-outside-"));
  const store = new LocalObjectStorageAdapter({ directory: root });
  try {
    await store.ready;
    const secretPath = join(outside, "secret.txt");
    const { writeFile } = await import("node:fs/promises");
    await writeFile(secretPath, "private host data");
    await symlink(secretPath, join(root, "linked-object"), "file");
    await assert.rejects(store.getObject({ key: "linked-object" }));
    await assert.rejects(store.headObject({ key: "linked-object" }));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("returns a deterministic lexical subset when listing is bounded", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-object-order-"));
  const store = new LocalObjectStorageAdapter({ directory });
  try {
    for (const key of ["zeta/file", "alpha/file", "middle/file"]) {
      await store.putObject({ key, body: Buffer.from(key) });
    }
    const listed = await store.listObjects({ limit: 2 });
    assert.deepEqual(listed.map(item => item.key), ["alpha/file", "middle/file"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
