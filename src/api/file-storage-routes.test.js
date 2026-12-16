/*
 * BALABASE FILE STORAGE API TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BalaBaseFileStorage
} from "../storage/file-storage.js";

import {
  createFileStorageRoutes
} from "./file-storage-routes.js";

import {
  PERMISSIONS
} from "../security/permissions.js";

const directory = await mkdtemp(
  join(tmpdir(), "balabase-file-api-test-")
);

const fileStorage = new BalaBaseFileStorage({
  databasePath: join(directory, "files.sqlite"),
  storagePath: join(directory, "uploads")
});

const sessionManager = {
  async validateSession(token) {
    if (token !== "valid-test-session") return null;

    return { userId: "user-1" };
  }
};

const projectAuthorization = {
  async requireAccess({ userId, projectId, permission }) {
    if (userId !== "user-1" || projectId !== "project-1") {
      const error = new Error("Project not found.");
      error.code = "PROJECT_NOT_FOUND";
      throw error;
    }

    const allowed = [
      PERMISSIONS.RECORD_READ,
      PERMISSIONS.RECORD_CREATE,
      PERMISSIONS.RECORD_DELETE
    ];

    if (!allowed.includes(permission)) {
      throw new Error("Permission denied.");
    }

    return {
      authorized: true,
      ownerId: "owner-1",
      projectId
    };
  }
};

const handler = createFileStorageRoutes({
  fileStorage,
  sessionManager,
  projectAuthorization
});

const server = createServer((request, response) => {
  handler(request, response);
});

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

async function run() {
  await new Promise(resolve => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const baseURL = `http://127.0.0.1:${address.port}`;

  const headers = {
    Cookie: "balabase_session=valid-test-session"
  };

  try {
    const unauthenticated = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`
    );

    test("Reject unauthenticated requests", () => {
      assert.equal(unauthenticated.status, 401);
    });

    const uploadResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "text/plain",
          "X-File-Name": "test.txt"
        },
        body: "BalaBase API file test"
      }
    );

    const uploadBody = await uploadResponse.json();
    const fileId = uploadBody.file?.id;

    test("Upload an authenticated project file", () => {
      assert.equal(uploadResponse.status, 201);
      assert.equal(uploadBody.success, true);
      assert.ok(fileId);
    });

    const listResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      { headers }
    );

    const listBody = await listResponse.json();

    test("List project files", () => {
      assert.equal(listResponse.status, 200);
      assert.equal(listBody.files.length, 1);
      assert.equal(listBody.files[0].id, fileId);
    });

    const downloadResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/${fileId}`,
      { headers }
    );

    const downloaded = await downloadResponse.text();

    test("Download project file", () => {
      assert.equal(downloadResponse.status, 200);
      assert.equal(downloaded, "BalaBase API file test");
      assert.equal(
        downloadResponse.headers.get("x-content-type-options"),
        "nosniff"
      );
    });

    const deleteResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/${fileId}`,
      {
        method: "DELETE",
        headers
      }
    );

    const deleteBody = await deleteResponse.json();

    test("Delete project file", () => {
      assert.equal(deleteResponse.status, 200);
      assert.equal(deleteBody.success, true);
    });

    const missingResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/${fileId}`,
      { headers }
    );

    test("Reject downloading a deleted file", () => {
      assert.equal(missingResponse.status, 404);
    });

    const wrongProjectResponse = await fetch(
      `${baseURL}/api/storage/projects/project-2/files`,
      { headers }
    );

    test("Reject access to another project", () => {
      assert.equal(wrongProjectResponse.status, 404);
    });

  } catch (error) {
    console.error("FILE API TEST ERROR:", error);
    failed++;
  } finally {
    await new Promise(resolve => server.close(resolve));
    fileStorage.close();

    await rm(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\nBALABASE FILE STORAGE API TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL FILE STORAGE API TESTS PASSED");
  }
}

await run();
