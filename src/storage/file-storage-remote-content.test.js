import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { BalaBaseFileStorage } from "./file-storage.js";

test("uses verified remote bytes without writing a local content mirror", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-remote-files-"));
  const objects = new Map();
  const contentStore = {
    async putObject({ storedName, body }) {
      objects.set(storedName, Buffer.from(body));
      return { success: true };
    },
    async getObject({ storedName }) { return Buffer.from(objects.get(storedName)); },
    async deleteObject({ storedName }) { objects.delete(storedName); return { success: true }; }
  };
  const storage = new BalaBaseFileStorage({
    databasePath: join(root, "files.sqlite"),
    storagePath: join(root, "content"),
    contentStore
  });
  try {
    const source = Buffer.from("remote-backed upload");
    const uploaded = await storage.upload({
      ownerId: "owner-1", projectId: "project-1", filename: "sample.txt",
      contentType: "text/plain", data: source
    });
    assert.equal(objects.size, 1);
    const storedName = storage.database.prepare(
      "SELECT stored_name FROM stored_files WHERE id = ?"
    ).get(uploaded.id).stored_name;
    assert.equal(existsSync(storage.getStoredPath(storedName)), false);
    assert.equal(existsSync(join(root, "content")), false);
    assert.deepEqual((await storage.download("owner-1", "project-1", uploaded.id)).data, source);
    assert.equal(createHash("sha256").update(objects.get(storedName)).digest("hex"),
      createHash("sha256").update(source).digest("hex"));
    assert.equal((await storage.deleteFile("owner-1", "project-1", uploaded.id)).success, true);
    assert.equal(objects.size, 0);
  } finally {
    storage.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("rolls back the local copy when the remote write fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-remote-files-failure-"));
  const storage = new BalaBaseFileStorage({
    databasePath: join(root, "files.sqlite"),
    storagePath: join(root, "content"),
    contentStore: {
      async putObject() { throw new Error("remote unavailable"); },
      async getObject() { throw new Error("not used"); },
      async deleteObject() { return { success: true }; }
    }
  });
  try {
    await assert.rejects(storage.upload({
      ownerId: "owner-1", projectId: "project-1", filename: "sample.txt",
      contentType: "text/plain", data: Buffer.from("content")
    }), /remote unavailable/);
    assert.equal(storage.database.prepare("SELECT COUNT(*) AS count FROM stored_files").get().count, 0);
    assert.equal(existsSync(join(root, "content")), false);
  } finally {
    storage.close();
    rmSync(root, { recursive: true, force: true });
  }
});
