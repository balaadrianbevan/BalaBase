
/*
 * BALABASE FILE STORAGE TESTS
 * Module: File Storage Engine Verification
 * Version: 1.1.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BalaBaseFileStorage
} from "./file-storage.js";

const directory = await mkdtemp(
  join(tmpdir(), "balabase-files-test-")
);

const storage = new BalaBaseFileStorage({
  databasePath: join(directory, "files.sqlite"),
  storagePath: join(directory, "uploads")
});

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

async function run() {
  let uploaded;

  try {
    await test("Connect to file metadata database", async () => {
      assert.equal(
        storage.checkConnection().connected,
        true
      );
    });

    await test("Upload a file and create metadata", async () => {
      uploaded = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "hello.txt",
        contentType: "text/plain",
        data: Buffer.from("BalaBase file storage")
      });

      assert.ok(uploaded.id);
      assert.equal(uploaded.name, "hello.txt");
      assert.equal(uploaded.size, 21);
      assert.equal(uploaded.ownerId, "owner-1");
      assert.equal(uploaded.projectId, "project-1");
    });

    await test("Retrieve uploaded file metadata", async () => {
      const file = storage.getFile(
        "owner-1",
        "project-1",
        uploaded.id
      );

      assert.ok(file);
      assert.equal(file.id, uploaded.id);
      assert.equal(file.name, "hello.txt");
    });

    await test("List files belonging to a project", async () => {
      const files = storage.listFiles(
        "owner-1",
        "project-1"
      );

      assert.equal(files.length, 1);
      assert.equal(files[0].id, uploaded.id);
    });

    await test("Prevent files appearing in another project", async () => {
      assert.equal(
        storage.listFiles("owner-1", "project-2").length,
        0
      );
    });

    await test("Prevent files appearing under another owner", async () => {
      assert.equal(
        storage.listFiles("owner-2", "project-1").length,
        0
      );
    });

    await test("Download original file contents", async () => {
      const downloaded = await storage.download(
        "owner-1",
        "project-1",
        uploaded.id
      );

      assert.ok(downloaded);
      assert.equal(
        downloaded.data.toString(),
        "BalaBase file storage"
      );
    });

    await test("Reject empty files", async () => {
      await assert.rejects(
        storage.upload({
          ownerId: "owner-1",
          projectId: "project-1",
          filename: "empty.txt",
          contentType: "text/plain",
          data: Buffer.alloc(0)
        }),
        /Empty files/
      );
    });

    await test("Reject files exceeding the size limit", async () => {
      await assert.rejects(
        storage.upload({
          ownerId: "owner-1",
          projectId: "project-1",
          filename: "large.bin",
          contentType: "application/octet-stream",
          data: Buffer.alloc(10 * 1024 * 1024 + 1)
        }),
        /10 MB/
      );
    });

    await test("Reject invalid file data", async () => {
      await assert.rejects(
        storage.upload({
          ownerId: "owner-1",
          projectId: "project-1",
          filename: "invalid.txt",
          contentType: "text/plain",
          data: "not-a-buffer"
        }),
        /Buffer/
      );
    });

    await test("Sanitize path-like file names", async () => {
      const file = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "../../safe.txt",
        contentType: "text/plain",
        data: Buffer.from("safe")
      });

      assert.equal(file.name, "safe.txt");
    });

    await test("Reject download from another project", async () => {
      const result = await storage.download(
        "owner-1",
        "project-2",
        uploaded.id
      );

      assert.equal(result, null);
    });

    await test("Delete a file and remove its metadata", async () => {
      const result = await storage.deleteFile(
        "owner-1",
        "project-1",
        uploaded.id
      );

      assert.equal(result.success, true);

      assert.equal(
        storage.getFile(
          "owner-1",
          "project-1",
          uploaded.id
        ),
        null
      );
    });

    await test("Reject deletion from the wrong project", async () => {
      const result = await storage.deleteFile(
        "owner-1",
        "project-2",
        uploaded.id
      );

      assert.equal(result.success, false);
    });

    await test("Reject invalid owner identifiers", async () => {
      assert.throws(
        () => storage.listFiles("", "project-1"),
        /Invalid owner ID/
      );
    });

  } catch (error) {
    console.error("FILE STORAGE TEST ERROR:", error);
    failed++;
  } finally {
    storage.close();

    await rm(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\nBALABASE FILE STORAGE TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL FILE STORAGE TESTS PASSED");
  }
}

await run();
