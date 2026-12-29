/*
 * BALABASE FILE STORAGE TESTS
 * Module: File Storage Engine Verification
 * Version: 1.2.0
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
  BalaBaseFileStorage,
  MAX_FILE_SIZE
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
  let secondOwnerFile;

  try {
    await test("Connect to file metadata database", async () => {
      assert.equal(
        storage.checkConnection().connected,
        true
      );

      assert.equal(
        storage.checkConnection().version,
        "1.3.0"
      );
    });

    await test("Expose the correct maximum file size", async () => {
      assert.equal(
        MAX_FILE_SIZE,
        10 * 1024 * 1024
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
      assert.equal(storage.watermark.read().sequence, 1);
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

    await test("Do not expose internal storage filenames", async () => {
      const file = storage.getFile(
        "owner-1",
        "project-1",
        uploaded.id
      );

      assert.equal(
        Object.hasOwn(file, "stored_name"),
        false
      );

      assert.equal(
        Object.hasOwn(file, "storedName"),
        false
      );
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

    await test("Prevent metadata access from another owner", async () => {
      assert.equal(
        storage.getFile(
          "owner-2",
          "project-1",
          uploaded.id
        ),
        null
      );
    });

    await test("Prevent metadata access from another project", async () => {
      assert.equal(
        storage.getFile(
          "owner-1",
          "project-2",
          uploaded.id
        ),
        null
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

    await test("Reject download from another owner", async () => {
      const result = await storage.download(
        "owner-2",
        "project-1",
        uploaded.id
      );

      assert.equal(result, null);
    });

    await test("Reject download from another project", async () => {
      const result = await storage.download(
        "owner-1",
        "project-2",
        uploaded.id
      );

      assert.equal(result, null);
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
          data: Buffer.alloc(MAX_FILE_SIZE + 1)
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

    await test("Reject invalid owner identifiers", async () => {
      assert.throws(
        () => storage.listFiles("", "project-1"),
        /Invalid owner ID/
      );
    });

    await test("Reject invalid project identifiers", async () => {
      assert.throws(
        () => storage.listFiles("owner-1", ""),
        /Invalid project ID/
      );
    });

    await test("Reject invalid file identifiers", async () => {
      assert.throws(
        () => storage.getFile(
          "owner-1",
          "project-1",
          ""
        ),
        /Invalid file ID/
      );
    });

    await test("Replace invalid content types safely", async () => {
      const file = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "unknown.bin",
        contentType: "invalid content type",
        data: Buffer.from("content")
      });

      assert.equal(
        file.contentType,
        "application/octet-stream"
      );
    });

    await test("Keep files isolated between owners in the same project", async () => {
      secondOwnerFile = await storage.upload({
        ownerId: "owner-2",
        projectId: "project-1",
        filename: "owner-two.txt",
        contentType: "text/plain",
        data: Buffer.from("Owner two")
      });

      const ownerOneFiles = storage.listFiles(
        "owner-1",
        "project-1"
      );

      const ownerTwoFiles = storage.listFiles(
        "owner-2",
        "project-1"
      );

      assert.equal(
        ownerOneFiles.some(file => file.id === secondOwnerFile.id),
        false
      );

      assert.equal(
        ownerTwoFiles.length,
        1
      );

      assert.equal(
        ownerTwoFiles[0].id,
        secondOwnerFile.id
      );
    });

    await test("Reject deletion by another owner", async () => {
      const result = await storage.deleteFile(
        "owner-2",
        "project-1",
        uploaded.id
      );

      assert.equal(result.success, false);

      assert.ok(
        storage.getFile(
          "owner-1",
          "project-1",
          uploaded.id
        )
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

    await test("Delete a file and remove its metadata", async () => {
      const beforeSequence = storage.watermark.read().sequence;
      const result = await storage.deleteFile(
        "owner-1",
        "project-1",
        uploaded.id
      );

      assert.equal(result.success, true);
      assert.equal(storage.watermark.read().sequence, beforeSequence + 1);

      assert.equal(
        storage.getFile(
          "owner-1",
          "project-1",
          uploaded.id
        ),
        null
      );
    });

    await test("Persists the file metadata watermark after reopening", async () => {
      const reopened = new BalaBaseFileStorage({
        databasePath: join(directory, "files.sqlite"),
        storagePath: join(directory, "uploads")
      });
      assert.equal(
        reopened.watermark.read().sequence,
        storage.watermark.read().sequence
      );
      reopened.close();
    });

    await test("Reject downloading a deleted file", async () => {
      const result = await storage.download(
        "owner-1",
        "project-1",
        uploaded.id
      );

      assert.equal(result, null);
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

  console.log("\nBALABASE FILE STORAGE SECURITY TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL FILE STORAGE SECURITY TESTS PASSED");
  }
}

await run();
