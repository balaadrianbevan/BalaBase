
/*
 * BALABASE FILE STORAGE RELIABILITY TESTS
 * Module: Concurrency, Integrity and Recovery
 * Version: 1.1.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  readdir
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BalaBaseFileStorage
} from "./file-storage.js";

const directory = await mkdtemp(
  join(tmpdir(), "balabase-reliability-test-")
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
  let originalFile;
  let concurrentFiles = [];
  let duplicateFiles = [];

  try {
    await test("Connect to file metadata database", async () => {
      assert.equal(storage.checkConnection().connected, true);
    });

    // BASIC UPLOAD

    await test("Upload a file successfully", async () => {
      originalFile = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "hello.txt",
        contentType: "text/plain",
        data: Buffer.from("BalaBase reliability test")
      });

      assert.ok(originalFile.id);
      assert.equal(originalFile.name, "hello.txt");
    });

    // METADATA INTEGRITY

    await test("Preserve file metadata correctly", async () => {
      const metadata = storage.getFile(
        "owner-1",
        "project-1",
        originalFile.id
      );

      assert.ok(metadata);
      assert.equal(metadata.id, originalFile.id);
      assert.equal(metadata.ownerId, "owner-1");
      assert.equal(metadata.projectId, "project-1");
      assert.equal(metadata.name, "hello.txt");
      assert.equal(metadata.size, 25);
      assert.equal(metadata.contentType, "text/plain");
      assert.ok(metadata.createdAt);
    });

    // ORIGINAL CONTENT INTEGRITY

    await test("Preserve original file contents", async () => {
      const result = await storage.download(
        "owner-1",
        "project-1",
        originalFile.id
      );

      assert.equal(
        result.data.toString(),
        "BalaBase reliability test"
      );
    });

    // CONCURRENT UPLOADS

    await test("Handle concurrent file uploads", async () => {
      concurrentFiles = await Promise.all(
        Array.from({ length: 5 }, (_, index) =>
          storage.upload({
            ownerId: "owner-1",
            projectId: "project-1",
            filename: `concurrent-${index}.txt`,
            contentType: "text/plain",
            data: Buffer.from(`Concurrent file ${index}`)
          })
        )
      );

      assert.equal(concurrentFiles.length, 5);

      for (const file of concurrentFiles) {
        assert.ok(file.id);
      }
    });

    await test("Keep concurrent file IDs unique", async () => {
      const ids = concurrentFiles.map(file => file.id);

      assert.equal(new Set(ids).size, 5);
    });

    // DUPLICATE FILENAMES

    await test("Allow duplicate original filenames", async () => {
      duplicateFiles = await Promise.all([
        storage.upload({
          ownerId: "owner-1",
          projectId: "project-1",
          filename: "duplicate.txt",
          contentType: "text/plain",
          data: Buffer.from("First duplicate")
        }),
        storage.upload({
          ownerId: "owner-1",
          projectId: "project-1",
          filename: "duplicate.txt",
          contentType: "text/plain",
          data: Buffer.from("Second duplicate")
        })
      ]);

      assert.equal(duplicateFiles.length, 2);
      assert.notEqual(
        duplicateFiles[0].id,
        duplicateFiles[1].id
      );
      assert.equal(duplicateFiles[0].name, "duplicate.txt");
      assert.equal(duplicateFiles[1].name, "duplicate.txt");
    });

    await test("Keep duplicate filename contents separate", async () => {
      const first = await storage.download(
        "owner-1",
        "project-1",
        duplicateFiles[0].id
      );

      const second = await storage.download(
        "owner-1",
        "project-1",
        duplicateFiles[1].id
      );

      assert.equal(first.data.toString(), "First duplicate");
      assert.equal(second.data.toString(), "Second duplicate");
    });

    // PROJECT ISOLATION

    await test("Prevent cross-project file access", async () => {
      assert.equal(
        storage.listFiles("owner-1", "project-2").length,
        0
      );

      assert.equal(
        storage.getFile(
          "owner-1",
          "project-2",
          originalFile.id
        ),
        null
      );
    });

    await test("Prevent cross-owner file access", async () => {
      assert.equal(
        storage.listFiles("owner-2", "project-1").length,
        0
      );

      assert.equal(
        storage.getFile(
          "owner-2",
          "project-1",
          originalFile.id
        ),
        null
      );
    });

    // FAILED UPLOAD RECOVERY

    await test("Remove stored content after metadata failure", async () => {
      const before = await readdir(storage.storagePath);

      storage.database.exec(`
        CREATE TRIGGER fail_file_insert
        BEFORE INSERT ON stored_files
        BEGIN
          SELECT RAISE(ABORT, 'forced test failure');
        END;
      `);

      try {
        await assert.rejects(
          storage.upload({
            ownerId: "owner-1",
            projectId: "project-1",
            filename: "failed-upload.txt",
            contentType: "text/plain",
            data: Buffer.from("This upload must fail")
          }),
          /forced test failure/
        );
      } finally {
        storage.database.exec(
          "DROP TRIGGER IF EXISTS fail_file_insert;"
        );
      }

      const after = await readdir(storage.storagePath);

      assert.deepEqual(
        after.sort(),
        before.sort()
      );
    });

    // INVALID FILES

    await test("Reject empty file uploads", async () => {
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

    await test("Reject files exceeding 10 MB", async () => {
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

    // DELETION

    await test("Reject deletion from another project", async () => {
      const result = await storage.deleteFile(
        "owner-1",
        "project-2",
        originalFile.id
      );

      assert.equal(result.success, false);

      assert.ok(
        storage.getFile(
          "owner-1",
          "project-1",
          originalFile.id
        )
      );
    });

    await test("Delete original file successfully", async () => {
      const result = await storage.deleteFile(
        "owner-1",
        "project-1",
        originalFile.id
      );

      assert.equal(result.success, true);

      assert.equal(
        storage.getFile(
          "owner-1",
          "project-1",
          originalFile.id
        ),
        null
      );
    });

    await test("Reject downloading a deleted file", async () => {
      const result = await storage.download(
        "owner-1",
        "project-1",
        originalFile.id
      );

      assert.equal(result, null);
    });

    await test("Delete duplicate files independently", async () => {
      for (const file of duplicateFiles) {
        const result = await storage.deleteFile(
          "owner-1",
          "project-1",
          file.id
        );

        assert.equal(result.success, true);
      }
    });

    await test("Delete concurrent uploads independently", async () => {
      for (const file of concurrentFiles) {
        const result = await storage.deleteFile(
          "owner-1",
          "project-1",
          file.id
        );

        assert.equal(result.success, true);
      }
    });

    await test("Return empty project listing after cleanup", async () => {
      assert.equal(
        storage.listFiles("owner-1", "project-1").length,
        0
      );
    });

  } catch (error) {
    console.error("UNEXPECTED FILE STORAGE ERROR:");
    console.error(error);
    failed++;
  } finally {
    storage.close();

    await rm(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\n======================================");
  console.log("BALABASE FILE STORAGE RELIABILITY");
  console.log("======================================");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log("======================================");

  if (failed > 0) {
    process.exitCode = 1;
    console.error("SOME RELIABILITY TESTS FAILED");
  } else {
    console.log("ALL RELIABILITY TESTS PASSED");
  }
}

await run();
