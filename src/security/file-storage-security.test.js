
/*
 * BALABASE FILE STORAGE SECURITY TESTS
 * Module: File Access and Project Authorization Verification
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  BalaBaseFileStorageSecurity,
  FileStorageSecurityError
} from "./file-storage-security.js";

import { PERMISSIONS } from "./permissions.js";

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

const files = new Map([
  ["file-1", {
    id: "file-1",
    name: "document.txt",
    ownerId: "owner-1",
    projectId: "project-1"
  }]
]);

let deniedPermission = null;
let deniedAccess = false;

const projectAuthorization = {
  async requireAccess({ userId, projectId, permission }) {
    if (deniedAccess) {
      throw new Error("Access denied.");
    }

    deniedPermission = permission;

    return {
      authorized: true,
      userId,
      projectId,
      ownerId: "owner-1",
      role: "owner"
    };
  }
};

const fileStorage = {
  getFile(ownerId, projectId, fileId) {
    const file = files.get(fileId);

    if (
      !file ||
      file.ownerId !== ownerId ||
      file.projectId !== projectId
    ) {
      return null;
    }

    return file;
  }
};

const security = new BalaBaseFileStorageSecurity({
  projectAuthorization,
  fileStorage
});

async function run() {
  await test("Require project authorization service", async () => {
    assert.throws(
      () => new BalaBaseFileStorageSecurity({
        fileStorage
      }),
      /project authorization/
    );
  });

  await test("Require file storage service", async () => {
    assert.throws(
      () => new BalaBaseFileStorageSecurity({
        projectAuthorization
      }),
      /file storage/
    );
  });

  await test("Authorize file uploads", async () => {
    const result = await security.authorizeUpload({
      userId: "user-1",
      projectId: "project-1"
    });

    assert.equal(result.authorized, true);
    assert.equal(result.operation, "upload");
    assert.equal(
      result.permission,
      PERMISSIONS.RECORD_CREATE
    );
    assert.equal(result.ownerId, "owner-1");
  });

  await test("Authorize file downloads", async () => {
    const result = await security.authorizeDownload({
      userId: "user-1",
      projectId: "project-1",
      fileId: "file-1"
    });

    assert.equal(result.authorized, true);
    assert.equal(result.operation, "download");
    assert.equal(
      result.permission,
      PERMISSIONS.RECORD_READ
    );
    assert.equal(result.file.id, "file-1");
  });

  await test("Authorize file deletion", async () => {
    const result = await security.authorizeDelete({
      userId: "user-1",
      projectId: "project-1",
      fileId: "file-1"
    });

    assert.equal(result.authorized, true);
    assert.equal(result.operation, "delete");
    assert.equal(
      result.permission,
      PERMISSIONS.RECORD_DELETE
    );
  });

  await test("Reject unauthorized project access", async () => {
    deniedAccess = true;

    await assert.rejects(
      security.authorizeUpload({
        userId: "user-1",
        projectId: "project-1"
      })
    );

    deniedAccess = false;
  });

  await test("Reject invalid user identifiers", async () => {
    await assert.rejects(
      security.authorizeUpload({
        userId: "",
        projectId: "project-1"
      }),
      /Invalid user ID/
    );
  });

  await test("Reject invalid project identifiers", async () => {
    await assert.rejects(
      security.authorizeUpload({
        userId: "user-1",
        projectId: ""
      }),
      /Invalid project ID/
    );
  });

  await test("Reject invalid file identifiers", async () => {
    await assert.rejects(
      security.authorizeDownload({
        userId: "user-1",
        projectId: "project-1",
        fileId: ""
      }),
      /Invalid file ID/
    );
  });

  await test("Reject downloads of nonexistent files", async () => {
    await assert.rejects(
      security.authorizeDownload({
        userId: "user-1",
        projectId: "project-1",
        fileId: "missing-file"
      }),
      error => {
        assert.ok(error instanceof FileStorageSecurityError);
        assert.equal(error.status, 404);
        return true;
      }
    );
  });

  await test("Reject deletion of nonexistent files", async () => {
    await assert.rejects(
      security.authorizeDelete({
        userId: "user-1",
        projectId: "project-1",
        fileId: "missing-file"
      }),
      error => {
        assert.equal(error.code, "FILE_NOT_FOUND");
        return true;
      }
    );
  });

  await test("Use the trusted owner ID from authorization", async () => {
    const result = await security.authorizeDownload({
      userId: "user-1",
      projectId: "project-1",
      fileId: "file-1"
    });

    assert.equal(result.ownerId, "owner-1");
  });

  await test("Check file access successfully", async () => {
    const result = await security.checkFileAccess({
      userId: "user-1",
      projectId: "project-1",
      fileId: "file-1"
    });

    assert.equal(result.allowed, true);
    assert.equal(result.file.id, "file-1");
  });

  await test("Report denied file access", async () => {
    deniedAccess = true;

    const result = await security.checkFileAccess({
      userId: "user-1",
      projectId: "project-1",
      fileId: "file-1"
    });

    assert.equal(result.allowed, false);

    deniedAccess = false;
  });

  console.log("\nBALABASE FILE STORAGE SECURITY RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL SECURITY TESTS PASSED");
  }
}

await run();
