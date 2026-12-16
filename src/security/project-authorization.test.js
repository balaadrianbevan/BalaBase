
/*
 * BALABASE PROJECT AUTHORIZATION TESTS
 * Module: Trusted Project Ownership and Access Control Tests
 * Version: 1.1.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Trusted security contexts
 * - Project ownership
 * - Project membership
 * - Role-based permissions
 * - Invalid and fabricated identities
 * - Database failure handling
 * - Deny-by-default enforcement
 */

import assert from "node:assert/strict";

import {
  BalaBaseProjectAuthorization,
  ProjectAuthorizationError
} from "./project-authorization.js";

import {
  BalaBaseSecurityContext
} from "./security-context.js";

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

/*
 * Generate genuine security contexts.
 *
 * Identity is obtained from the mock server-side
 * session manager, never from authorization input.
 */
async function createSecurityContext(userId) {
  const sessionManager = {
    async validateSession(token) {
      if (token !== "A".repeat(32)) {
        return null;
      }

      return {
        userId,
        expiresAt: new Date(
          Date.now() + 60 * 60 * 1000
        ).toISOString()
      };
    }
  };

  const security = new BalaBaseSecurityContext(
    sessionManager
  );

  return security.authenticateSession(
    "A".repeat(32)
  );
}

/*
 * Mock project database.
 */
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
      return members.get(
        `${projectId}:${userId}`
      ) || null;
    }
  };
}

function createAuthorization(
  store = createMockStore()
) {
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

/*
 * 1. Constructor validation.
 */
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

/*
 * 2. Trusted identity and ownership.
 */
await test("Allow project owner to read project", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("owner-1");

  const result = await authorization.authorize({
    securityContext,
    projectId: "project-1",
    permission: PERMISSIONS.PROJECT_READ
  });

  assert.equal(result.authorized, true);
  assert.equal(result.userId, "owner-1");
  assert.equal(result.role, "owner");
});

await test("Allow project owner full permissions", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("owner-1");

  const result = await authorization.authorize({
    securityContext,
    projectId: "project-1",
    permission: PERMISSIONS.PROJECT_DELETE
  });

  assert.equal(result.authorized, true);
  assert.equal(result.role, "owner");
});

/*
 * 3. Editor permissions.
 */
await test("Allow editor to create records", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("editor-1");

  const result = await authorization.authorize({
    securityContext,
    projectId: "project-1",
    permission: PERMISSIONS.RECORD_CREATE
  });

  assert.equal(result.authorized, true);
  assert.equal(result.role, "editor");
});

await test("Allow editor to update records", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("editor-1");

  const result = await authorization.authorize({
    securityContext,
    projectId: "project-1",
    permission: PERMISSIONS.RECORD_UPDATE
  });

  assert.equal(result.authorized, true);
});

await test("Reject editor project deletion", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("editor-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_DELETE
    }),
    "PERMISSION_DENIED"
  );
});

/*
 * 4. Viewer permissions.
 */
await test("Allow viewer to read records", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("viewer-1");

  const result = await authorization.authorize({
    securityContext,
    projectId: "project-1",
    permission: PERMISSIONS.RECORD_READ
  });

  assert.equal(result.authorized, true);
  assert.equal(result.role, "viewer");
});

await test("Reject viewer record updates", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("viewer-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "project-1",
      permission: PERMISSIONS.RECORD_UPDATE
    }),
    "PERMISSION_DENIED"
  );
});

/*
 * 5. Membership and project isolation.
 */
await test("Reject user without project membership", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("unknown-user");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "PROJECT_ACCESS_DENIED"
  );
});

await test("Reject missing project", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("owner-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "missing-project",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "PROJECT_NOT_FOUND"
  );
});

/*
 * 6. Reject untrusted identity input.
 */
await test("Reject plain userId without security context", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      userId: "owner-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_SECURITY_CONTEXT"
  );
});

await test("Reject fabricated security context", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext: {
        userId: "owner-1",
        verified: true
      },
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_SECURITY_CONTEXT"
  );
});

await test("Reject null security context", async () => {
  const authorization = createAuthorization();

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext: null,
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_SECURITY_CONTEXT"
  );
});

await test("Ignore caller-supplied identity when context belongs to another user", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("viewer-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      userId: "owner-1",
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_DELETE
    }),
    "PERMISSION_DENIED"
  );
});

/*
 * 7. Input validation.
 */
await test("Reject invalid project ID", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("owner-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "INVALID_PROJECT_ID"
  );
});

await test("Reject unknown permission", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("owner-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "project-1",
      permission: "unknown:permission"
    }),
    "INVALID_PERMISSION"
  );
});

/*
 * 8. Membership integrity.
 */
await test("Reject invalid membership role", async () => {
  const store = createMockStore();

  store.getMember = async () => ({
    project_id: "project-1",
    user_id: "editor-1",
    role: "administrator"
  });

  const authorization = createAuthorization(store);
  const securityContext =
    await createSecurityContext("editor-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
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
  const securityContext =
    await createSecurityContext("editor-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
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
  const securityContext =
    await createSecurityContext("editor-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_DELETE
    }),
    "INVALID_MEMBERSHIP"
  );
});

/*
 * 9. Database failure handling.
 */
await test("Handle project database lookup failure", async () => {
  const store = createMockStore();

  store.getProject = async () => {
    throw new Error("Database unavailable");
  };

  const authorization = createAuthorization(store);
  const securityContext =
    await createSecurityContext("owner-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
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
  const securityContext =
    await createSecurityContext("editor-1");

  await expectAuthorizationError(
    () => authorization.authorize({
      securityContext,
      projectId: "project-1",
      permission: PERMISSIONS.PROJECT_READ
    }),
    "MEMBERSHIP_LOOKUP_FAILED"
  );
});

/*
 * 10. requireAccess.
 */
await test("Require access returns verified authorization", async () => {
  const authorization = createAuthorization();
  const securityContext =
    await createSecurityContext("viewer-1");

  const result = await authorization.requireAccess({
    securityContext,
    projectId: "project-1",
    permission: PERMISSIONS.PROJECT_READ
  });

  assert.equal(result.authorized, true);
  assert.equal(result.userId, "viewer-1");
  assert.equal(result.projectId, "project-1");
  assert.equal(result.role, "viewer");
});

/*
 * Final test report.
 */
console.log("\nPROJECT AUTHORIZATION TEST SUMMARY");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log(
    "\nAll project authorization tests passed."
  );
}
