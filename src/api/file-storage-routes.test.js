
/*
 * BALABASE FILE STORAGE API SECURITY TESTS
 * Version: 1.2.0
 * Copyright (c) 2026 BALABASE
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
  join(tmpdir(), "balabase-file-api-security-")
);

const fileStorage = new BalaBaseFileStorage({
  databasePath: join(directory, "files.sqlite"),
  storagePath: join(directory, "uploads")
});

let sessionValid = true;
let deniedPermission = null;
let projectExists = true;

const trustedSecurityContext = Object.freeze(
  Object.create(null)
);

const securityContextAuthenticator = {
  async authenticateSession(token) {
    if (
      token !== "valid-test-session" ||
      !sessionValid
    ) {
      return null;
    }

    return trustedSecurityContext;
  }
};

const projectAuthorization = {
  projectStore: {
    async getProject(projectId) {
      return projectExists ? { id: projectId, owner_user_id: "owner-1" } : null;
    }
  },
  async requireAccess({
    securityContext,
    projectId,
    permission
  }) {
    if (
      !projectExists ||
      securityContext !== trustedSecurityContext ||
      projectId !== "project-1"
    ) {
      const error = new Error("Project not found.");
      error.code = "PROJECT_NOT_FOUND";
      throw error;
    }

    if (permission === deniedPermission) {
      const error = new Error("Permission denied.");
      error.code = "PERMISSION_DENIED";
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

const asyncListFileStorage = new Proxy(fileStorage, {
  get(target, property) {
    if (property === "listFiles") {
      return async (...args) => target.listFiles(...args);
    }
    const value = Reflect.get(target, property, target);
    return typeof value === "function" ? value.bind(target) : value;
  }
});

const handler = createFileStorageRoutes({
  quotaStore: {
    getUsage(ownerId, projectId) {
      return { ownerId, projectId, usedBytes: 512, usedFiles: 2, reservedBytes: 64, reservedFiles: 1, maxBytes: 4096, maxFiles: 20, availableBytes: 3520, availableFiles: 17, updatedAt: "2027-01-01T00:00:00.000Z" };
    }
  },
  fileStorage: asyncListFileStorage,
  securityContextAuthenticator,
  projectAuthorization,
  apiKeys: {
    verify(token, { projectId, requiredScope }) {
      if (token !== "bb_live_test-token" || projectId !== "project-1") return null;
      if (requiredScope === "storage:read" || requiredScope === "storage:write") {
        return { keyId: "api-key-1", projectId, scopes: [requiredScope] };
      }
      return null;
    }
  }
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

  let fileId;

  try {
    // AUTHENTICATION TESTS

    const unauthenticated = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`
    );

    test("Reject unauthenticated requests", () => {
      assert.equal(unauthenticated.status, 401);
    });

    const invalidSession = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        headers: {
          Cookie: "balabase_session=invalid-test-session"
        }
      }
    );

    test("Reject invalid session tokens", () => {
      assert.equal(invalidSession.status, 401);
    });

    const malformedCookie = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        headers: {
          Cookie: "balabase_session=%E0%A4%A"
        }
      }
    );

    test("Reject malformed authentication cookies", () => {
      assert.equal(malformedCookie.status, 401);
    });

    const unknownEndpoint = await fetch(
      `${baseURL}/api/storage/unknown`
    );

    test("Reject unknown storage endpoints", () => {
      assert.equal(unknownEndpoint.status, 404);
    });

    const quotaResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/quota`,
      { headers }
    );
    const quotaPayload = await quotaResponse.json();
    test("Expose sanitized project storage quota to authorized sessions", () => {
      assert.equal(quotaResponse.status, 200);
      assert.deepEqual(quotaPayload.quota, {
        usedBytes: 512, usedFiles: 2, reservedBytes: 64, reservedFiles: 1,
        maxBytes: 4096, maxFiles: 20, availableBytes: 3520, availableFiles: 17,
        updatedAt: "2027-01-01T00:00:00.000Z"
      });
      assert.equal("ownerId" in quotaPayload.quota, false);
      assert.equal("projectId" in quotaPayload.quota, false);
    });

    const apiKeyQuotaResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/quota`,
      { headers: { Authorization: "Bearer bb_live_test-token" } }
    );
    test("Allow storage:read project keys to read quota", () => {
      assert.equal(apiKeyQuotaResponse.status, 200);
    });

    deniedPermission = PERMISSIONS.RECORD_READ;
    const deniedQuotaResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/quota`,
      { headers }
    );
    deniedPermission = null;
    test("Enforce project read permission for quota disclosure", () => {
      assert.equal(deniedQuotaResponse.status, 403);
    });

    const unsupportedMethod = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        method: "PUT",
        headers
      }
    );

    test("Reject unsupported HTTP methods", () => {
      assert.equal(unsupportedMethod.status, 405);
    });

    const traversalFileId = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/%2e%2e%2fsecret`,
      { headers }
    );

    test("Reject encoded path traversal in file identifiers", () => {
      assert.equal(traversalFileId.status, 400);
    });

    // API KEY AUTHENTICATION TESTS

    const apiKeyList = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      { headers: { Authorization: "Bearer bb_live_test-token" } }
    );

    test("List project files with a scoped API key", () => {
      assert.equal(apiKeyList.status, 200);
    });

    const apiKeyUpload = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer bb_live_test-token",
          "Content-Type": "text/plain",
          "X-File-Name": "api-key-upload.txt"
        },
        body: "API key storage write"
      }
    );

    test("Upload project files with a storage-write API key", () => {
      assert.equal(apiKeyUpload.status, 201);
    });

    // PROJECT AUTHORIZATION TESTS

    deniedPermission = PERMISSIONS.RECORD_READ;

    const deniedRead = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      { headers }
    );

    test("Reject users without file read permission", () => {
      assert.equal(deniedRead.status, 403);
    });

    deniedPermission = null;
    projectExists = false;

    const missingProject = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      { headers }
    );

    test("Reject access to nonexistent projects", () => {
      assert.equal(missingProject.status, 404);
    });

    projectExists = true;

    // UPLOAD VALIDATION TESTS

    const missingFilename = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "text/plain"
        },
        body: "test"
      }
    );

    test("Reject uploads without a filename", () => {
      assert.equal(missingFilename.status, 400);
    });

    const emptyUpload = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "text/plain",
          "X-File-Name": "empty.txt"
        },
        body: ""
      }
    );

    test("Reject empty file uploads", () => {
      assert.equal(emptyUpload.status, 400);
    });

    // SUCCESSFUL UPLOAD

    const uploadResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "text/plain",
          "X-File-Name": "test.txt",
          "X-Owner-ID": "untrusted-owner"
        },
        body: "BalaBase API security test"
      }
    );

    const uploadBody = await uploadResponse.json();
    fileId = uploadBody.file?.id;

    test("Upload an authenticated project file", () => {
      assert.equal(uploadResponse.status, 201);
      assert.equal(uploadBody.success, true);
      assert.ok(fileId);
    });

    // HOST COOKIE TEST

    const hostCookieList = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      {
        headers: {
          Cookie: "__Host-balabase_session=valid-test-session"
        }
      }
    );

    test("Accept the secure host session cookie", () => {
      assert.equal(hostCookieList.status, 200);
    });

    // FILE LISTING

    const listResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files`,
      { headers }
    );

    const listBody = await listResponse.json();

    test("List project files", () => {
      assert.equal(listResponse.status, 200);
      assert.equal(listBody.files.length, 2);
      assert.ok(listBody.files.some(file => file.id === fileId));
    });

    // DOWNLOAD

    const downloadResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/${fileId}`,
      { headers }
    );

    const downloaded = await downloadResponse.text();

    test("Download project file", () => {
      assert.equal(downloadResponse.status, 200);
      assert.equal(
        downloaded,
        "BalaBase API security test"
      );
    });

    test("Protect downloaded content against MIME sniffing", () => {
      assert.equal(
        downloadResponse.headers.get("x-content-type-options"),
        "nosniff"
      );
    });

    test("Send downloads as attachments", () => {
      assert.match(
        downloadResponse.headers.get("content-disposition") || "",
        /^attachment;/
      );
    });

    // DELETE PERMISSION

    deniedPermission = PERMISSIONS.RECORD_DELETE;

    const deniedDelete = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/${fileId}`,
      {
        method: "DELETE",
        headers
      }
    );

    test("Reject deletion without delete permission", () => {
      assert.equal(deniedDelete.status, 403);
    });

    deniedPermission = null;

    // DELETE FILE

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

    // VERIFY DELETION

    const missingResponse = await fetch(
      `${baseURL}/api/storage/projects/project-1/files/${fileId}`,
      { headers }
    );

    test("Reject downloading a deleted file", () => {
      assert.equal(missingResponse.status, 404);
    });

    // PROJECT ISOLATION

    const wrongProjectResponse = await fetch(
      `${baseURL}/api/storage/projects/project-2/files`,
      { headers }
    );

    test("Reject access to another project without revealing its contents", () => {
      assert.equal(wrongProjectResponse.status, 404);
    });

  } catch (error) {
    console.error("FILE API SECURITY TEST ERROR:", error);
    failed++;
  } finally {
    await new Promise(resolve => server.close(resolve));

    fileStorage.close();

    await rm(directory, {
      recursive: true,
      force: true
    });
  }

  console.log("\nBALABASE FILE STORAGE API SECURITY RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL FILE STORAGE API SECURITY TESTS PASSED");
  }
}

await run();
