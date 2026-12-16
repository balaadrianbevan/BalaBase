
/*
 * BALABASE FILE STORAGE RELIABILITY TESTS
 * Module: Concurrent Uploads, Integrity and Failure Recovery
 * Version: 1.0.0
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
  join(tmpdir(), "balabase-reliability-")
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
  try {
    await test("Upload multiple files concurrently", async () => {
      const uploads = await Promise.all(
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

      assert.equal(uploads.length, 5);

      const ids = uploads.map(file => file.id);

      assert.equal(
        new Set(ids).size,
        5
      );
    });

    await test("Preserve separate contents for duplicate filenames", async () => {
      const first = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "duplicate.txt",
        contentType: "text/plain",
        data: Buffer.from("First content")
      });

      const second = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "duplicate.txt",
        contentType: "text/plain",
        data: Buffer.from("Second content")
      });

      assert.notEqual(first.id, second.id);

      const firstDownload = await storage.download(
        "owner-1",
        "project-1",
        first.id
      );

      const secondDownload = await storage.download(
        "owner-1",
        "project-1",
        second.id
      );

      assert.equal(
        firstDownload.data.toString(),
        "First content"
      );

      assert.equal(
        secondDownload.data.toString(),
        "Second content"
      );
    });

    await test("Prevent cross-project file access", async () => {
      const file = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-private",
        filename: "private.txt",
        contentType: "text/plain",
        data: Buffer.from("Private project data")
      });

      assert.equal(
        storage.getFile(
          "owner-1",
          "project-public",
          file.id
        ),
        null
      );

      assert.equal(
        await storage.download(
          "owner-1",
          "project-public",
          file.id
        ),
        null
      );
    });

    await test("Prevent cross-owner file access", async () => {
      const file = await storage.upload({
        ownerId: "owner-1",
        projectId: "project-1",
        filename: "owner-only.txt",
        contentType: "text/plain",
        data: Buffer.from("Owner only")
      });

      assert.equal(
        storage.getFile(
          "owner-2",
          "project-1",
          file.id
        ),
        null
      );

      assert.equal(
        await storage.download(
          "owner-2",
          "project-1",
          file.id
        ),
        null
      );
    });

    await test("Keep uploaded data intact", async () => {
      const original = Buffer.from(
        "BalaBase reliability verification"
      );

      const file = await storage.upload({
        ownerId: "owner-2",
        projectId: "project-2",
        filename: "integrity.txt",
        contentType: "text/plain",
        data: original
      });

      const downloaded = await storage.download(
        "owner-2",
        "project-2",
        file.id
      );

      assert.deepEqual(
        downloaded.data,
        original
      );

      assert.equal(
        downloaded.file.size,
        original.length
      );
    });

    await test("Handle repeated uploads without ID collisions", async () => {
      const uploads = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          storage.upload({
            ownerId: "owner-3",
            projectId: "project-3",
            filename: "repeated.txt",
            contentType: "text/plain",
            data: Buffer.from(`Record ${index}`)
          })
        )
      );

      const ids = uploads.map(file => file.id);

      assert.equal(
        new Set(ids).size,
        20
      );

      assert.equal(
        storage.listFiles(
          "owner-3",
          "project-3"
        ).length,
        20
      );
    });

    await test("Clean up stored file after metadata insertion failure", async () => {
      storage.database.exec(`
        CREATE TRIGGER reject_file_metadata
        BEFORE INSERT ON stored_files
        BEGIN
          SELECT RAISE(ABORT, 'Simulated metadata failure');
        END;
      `);

      await assert.rejects(
        storage.upload({
          ownerId: "owner-4",
          projectId: "project-4",
          filename: "failed.txt",
          contentType: "text/plain",
          data: Buffer.from("Should be cleaned up")
        }),
        /Simulated metadata failure/
      );

      storage.database.exec(`
        DROP TRIGGER reject_file_metadata;
      `);

      assert.equal(
        storage.listFiles(
          "owner-4",
          "project-4"
        ).length,
        0
      );
    });

    await test("Delete file without affecting other files", async () => {
      const first = await storage.upload({
        ownerId: "owner-5",
        projectId: "project-5",
        filename: "first.txt",
        contentType: "text/plain",
        data: Buffer.from("First")
      });

      const second = await storage.upload({
        ownerId: "owner-5",
        projectId: "project-5",
        filename: "second.txt",
        contentType: "text/plain",
        data: Buffer.from("Second")
      });

      const deletion = await storage.deleteFile(
        "owner-5",
        "project-5",
        first.id
      );

      assert.equal(deletion.success, true);

      assert.equal(
        storage.getFile(
          "owner-5",
          "project-5",
          first.id
        ),
        null
      );

      assert.ok(
        storage.getFile(
          "owner-5",
          "project-5",
          second.id
        )
      );
    });

    await test("Reject deletion of a nonexistent file", async () => {
      const result = await storage.deleteFile(
        "owner-5",
        "project-5",
        "nonexistent-file"
      );

      assert.equal(result.success, false);
    });

  } catch (error) {
    console.error("RELIABILITY TEST ERROR:", error);
    failed++;
  } finally {
    storage.close();

    await rm(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\nBALABASE RELIABILITY TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL RELIABILITY TESTS PASSED");
  }
}

await run();
