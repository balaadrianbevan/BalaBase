
/*
 * BALABASE PROJECT AUTHORIZATION TESTS
 * Module: Project Ownership and Access Control Tests
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  BalaBaseProjectAuthorization,
  ProjectAuthorizationError
} from "./project-authorization.js";

import { PERMISSIONS } from "./permissions.js";

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

function createMockStore() {
  const projects = new Map([
    [
      "project-1",
      {
        id: "project-1",
        name: "Test Project",
        owner_user_id: "owner-1"
      }
    ]
  ]);

  const members = new Map([
    [
      "project-1:editor-1",
      {
        project_id: "project-1",
        user_id: "editor-1",
        role: "editor"
      }
    ],
    [
      "project-1:viewer-1",
      {
        project_id: "project-1",
        user_id: "viewer-1",
        role: "viewer"
      }
    ]
  ]);

  return {
    async getProject(projectId) {
      return projects.get(projectId) || null;
    },

    async getMember(projectId, userId) {
      return members.get(`${projectId}:${userId}`) || null;
    }
  };
}

function createAuthorization(store = createMockStore()) {
  return new BalaBaseProjectAuthorization(store);
}

async function expectAuthorizationError(
  callback,
  expectedCode
) {
  await assert.rejects(
    callback,
    error => {
      assert.ok(
        error instanceof ProjectAuthorizationError
      );

      assert.equal(error.code, expectedCode);

      return true;
    }
  );
}

await test("Reject missing project store", async () => {
  assert.throws(
    () => new BalaBaseProjectAuthorization(),
    ProjectAuthorizationError
  );
});

await test("Reject invalid project store", async () => {
  assert.throws(
    () => new BalaBaseProjectAuthorization({}),
    ProjectAuthorizationError
  );
});

await test("Allow project owner to read project", async () => {
  const authorization = createAuthorization();

  const result = await authorization.authorize({
    userId: "owner-1",
    projectId: "project-1",
    permission: PERMISSIONS.PROJECT_READ
  });

  assert.equal(result.authorized, true);
  assert.equal(result.role, "owner");
});

await test("Allow project owner full permissions", async () => {
  const authorization = createAuthorization();

  const result = await authorization.authorize({
    userId: "owner-1",
    projectId: "project-1",
    permission: PERMISSIONS.PROJECT_DELETE
  });

  assert.equal(result.authorized, true);
});

await test("Allow editor to create records", async () => {
  const authorization = createAuthorization();

  const result = await authorization.authorize({
    userId: "editor-1",
    projectId: "project-1",
    permission: PERMISSIONS.RECORD_CREATE
  });

  assert.equal(result.authorized, true);
  assert.equal(result.role, "editor");
});

await test("Allow editor to update records", async () => {
  const authorization = createAuthorization();

  const result = await authorization.authorize({
    userId: "editor-1",
    projectId: "project-1",
    permission: PERMISSIONS.RECORD_UPDATE
  });

  assert.equal(result.authorized, true);
});

await test("Reject editor project deletion", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "editor-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_DELETE
    }),
    "PERMISSION_DENIED"
  );
});

await test("Allow viewer to read records", async () => {
  const authorization = createAuthorization();

  const result = await authorization.authorize({
    userId: "viewer-1",
    projectId: "project-1",
    permission: PERMISSIONS.RECORD_READ
  });

  assert.equal(result.authorized, true);
  assert.equal(result.role, "viewer");
});

await test("Reject viewer record updates", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "viewer-1",
      projectId: "project-1",
      permission: PERMISSIONS.RECORD_UPDATE
    }),
    "PERMISSION_DENIED"
  );
});

await test("Reject user without project membership", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "unknown-user",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "PROJECT_ACCESS_DENIED"
  );
});

await test("Reject missing project", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "owner-1",
      projectId: "missing-project",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "PROJECT_NOT_FOUND"
  );
});

await test("Reject missing user ID", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_USER_ID"
  );
});

await test("Reject invalid project ID", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "owner-1",
      projectId: "",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_PROJECT_ID"
  );
});

await test("Reject unknown permission", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "owner-1",
      projectId: "project-1",
      permission: "unknown:permission"
    }),
    "INVALID_PERMISSION"
  );
});

await test("Reject invalid membership role", async () => {
  const store = createMockStore();

  store.getMember = async () => ({
    project_id: "project-1",
    user_id: "editor-1",
    role: "administrator"
  });

  const authorization = createAuthorization(store);

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "editor-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_MEMBERSHIP"
  );
});

await test("Reject mismatched membership identity", async () => {
  const store = createMockStore();

  store.getMember = async () => ({
    project_id: "project-1",
    user_id: "another-user",
    role: "editor"
  });

  const authorization = createAuthorization(store);

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "editor-1",
      projectId: "project-1",
      permission: PERMISSIONS.RECORD_READ
    }),
    "INVALID_MEMBERSHIP"
  );
});

await test("Reject owner role assigned through membership", async () => {
  const store = createMockStore();

  store.getMember = async () => ({
    project_id: "project-1",
    user_id: "editor-1",
    role: "owner"
  });

  const authorization = createAuthorization(store);

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "editor-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_DELETE
    }),
    "INVALID_MEMBERSHIP"
  );
});

await test("Handle project database lookup failure", async () => {
  const store = createMockStore();

  store.getProject = async () => {
    throw new Error("Database unavailable");
  };

  const authorization = createAuthorization(store);

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "owner-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "PROJECT_LOOKUP_FAILED"
  );
});

await test("Handle membership database lookup failure", async () => {
  const store = createMockStore();

  store.getMember = async () => {
    throw new Error("Database unavailable");
  };

  const authorization = createAuthorization(store);

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "editor-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "MEMBERSHIP_LOOKUP_FAILED"
  );
});

await test("Require access returns verified authorization", async () => {
  const authorization = createAuthorization();

  const result = await authorization.requireAccess({
    userId: "viewer-1",
    projectId: "project-1",
    permission: PERMISSIONS.PROJECT_READ
  });

  assert.equal(result.authorized, true);
  assert.equal(result.userId, "viewer-1");
  assert.equal(result.projectId, "project-1");
  assert.equal(result.role, "viewer");
});

console.log("\nPROJECT AUTHORIZATION TEST SUMMARY");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("\nAll project authorization tests passed.");
}
