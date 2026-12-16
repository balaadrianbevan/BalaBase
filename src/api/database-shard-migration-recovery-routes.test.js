
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY API TESTS
 * Module: Authenticated Recovery API Tests
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Authentication
 * - Project authorization
 * - Tenant isolation
 * - Permission enforcement
 * - Migration inspection
 * - Authorized reconciliation
 * - Invalid requests
 * - Error handling
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  createDatabaseShardMigrationRecoveryRoutes
} from "./database-shard-migration-recovery-routes.js";

const USER_ID = "user-test-001";
const OTHER_USER_ID = "user-test-002";
const PROJECT_ID = "project-test-001";
const OTHER_PROJECT_ID = "project-test-002";
const PLAN_ID = "migration-plan-001";

const SESSION_TOKEN =
  "balabase-test-session-token-12345678901234567890";

const COOKIE_NAME = "balabase_session";

const READ_PERMISSION =
  "database.migration.recovery.read";

const RECOVERY_PERMISSION =
  "database.migration.recovery.execute";

function createHistory(overrides = {}) {
  return {
    planId: PLAN_ID,
    userId: USER_ID,
    projectId: PROJECT_ID,
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    status: "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN",
    checksum: "test-checksum",
    ...overrides
  };
}

function createFixture(overrides = {}) {
  const calls = {
    authenticateSession: [],
    getTrustedUserId: [],
    projectAuthorization: [],
    listRecoverableMigrations: [],
    inspectMigration: [],
    reconcileMigration: [],
    historyLookup: []
  };

  const history = overrides.history === undefined
    ? createHistory()
    : overrides.history;

  const historyStore = {
    getByPlanId(planId, userId) {
      calls.historyLookup.push({ planId, userId });

      if (
        !history ||
        history.planId !== planId ||
        history.userId !== userId
      ) {
        return null;
      }

      return history;
    }
  };

  const recoveryManager = {
    historyStore,

    listRecoverableMigrations(userId, projectId) {
      calls.listRecoverableMigrations.push({
        userId,
        projectId
      });

      return overrides.records || [
        history
      ].filter(Boolean);
    },

    async inspectMigration(planId, userId) {
      calls.inspectMigration.push({
        planId,
        userId
      });

      if (overrides.inspectError) {
        throw overrides.inspectError;
      }

      return overrides.inspectResult || {
        planId,
        evidence: "UNKNOWN",
        sourceVerified: false,
        destinationVerified: false
      };
    },

    async reconcileMigration(planId, userId) {
      calls.reconcileMigration.push({
        planId,
        userId
      });

      if (overrides.reconcileError) {
        throw overrides.reconcileError;
      }

      return overrides.reconcileResult || {
        planId,
        status: "COPIED_AND_VERIFIED",
        reconciled: true
      };
    }
  };

  const securityContext = {
    async authenticateSession(token) {
      calls.authenticateSession.push(token);

      if (overrides.invalidSession) {
        throw new Error("Invalid session");
      }

      return {
        trusted: true,
        userId: USER_ID
      };
    },

    getTrustedUserId(context) {
      calls.getTrustedUserId.push(context);

      if (!context?.trusted) {
        throw new Error("Untrusted context");
      }

      return context.userId;
    }
  };

  const projectAuthorization = {
    async requireAccess(input) {
      calls.projectAuthorization.push(input);

      if (overrides.denyAccess) {
        const error = new Error("Access denied");
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }

      return {
        authorized: true,
        userId: input.userId,
        projectId: input.projectId
      };
    }
  };

  const handler =
    createDatabaseShardMigrationRecoveryRoutes({
      recoveryManager,
      securityContext,
      projectAuthorization,
      readPermission: READ_PERMISSION,
      recoveryPermission: RECOVERY_PERMISSION,
      cookieName: COOKIE_NAME
    });

  return {
    handler,
    calls,
    history,
    recoveryManager
  };
}

async function invoke(
  handler,
  {
    method = "GET",
    path,
    token = SESSION_TOKEN
  }
) {
  const headers = token
    ? {
        cookie: `${COOKIE_NAME}=${encodeURIComponent(token)}`
      }
    : {};

  const request = {
    method,
    url: path,
    headers
  };

  let statusCode = null;
  let responseBody = "";
  const responseHeaders = {};

  const response = {
    setHeader(name, value) {
      responseHeaders[name] = value;
    },

    writeHead(status, headers = {}) {
      statusCode = status;

      Object.assign(responseHeaders, headers);
    },

    end(body = "") {
      responseBody = body;
    }
  };

  await handler(request, response);

  let body;

  try {
    body = JSON.parse(responseBody);
  } catch {
    body = null;
  }

  return {
    statusCode,
    headers: responseHeaders,
    body
  };
}

function basePath(projectId = PROJECT_ID) {
  return `/api/database/projects/${projectId}/migration-recovery`;
}

/* --------------------------------------------------
   CONSTRUCTION TESTS
-------------------------------------------------- */

test("requires a recovery manager", () => {
  assert.throws(
    () =>
      createDatabaseShardMigrationRecoveryRoutes({
        securityContext: {},
        projectAuthorization: {}
      }),
    {
      code: "RECOVERY_MANAGER_REQUIRED"
    }
  );
});

test("requires a trusted security context", () => {
  const fixture = createFixture();

  assert.throws(
    () =>
      createDatabaseShardMigrationRecoveryRoutes({
        recoveryManager: fixture.recoveryManager,
        securityContext: {},
        projectAuthorization: {},
        readPermission: READ_PERMISSION,
        recoveryPermission: RECOVERY_PERMISSION,
        cookieName: COOKIE_NAME
      }),
    {
      code: "SECURITY_CONTEXT_REQUIRED"
    }
  );
});

test("requires project authorization", () => {
  const fixture = createFixture();

  assert.throws(
    () =>
      createDatabaseShardMigrationRecoveryRoutes({
        recoveryManager: fixture.recoveryManager,
        securityContext: {
          authenticateSession() {},
          getTrustedUserId() {}
        },
        projectAuthorization: {},
        readPermission: READ_PERMISSION,
        recoveryPermission: RECOVERY_PERMISSION,
        cookieName: COOKIE_NAME
      }),
    {
      code: "PROJECT_AUTHORIZATION_REQUIRED"
    }
  );
});

test("requires registered permissions", () => {
  const fixture = createFixture();

  assert.throws(
    () =>
      createDatabaseShardMigrationRecoveryRoutes({
        recoveryManager: fixture.recoveryManager,
        securityContext: {
          authenticateSession() {},
          getTrustedUserId() {}
        },
        projectAuthorization: {
          requireAccess() {}
        },
        readPermission: "",
        recoveryPermission: RECOVERY_PERMISSION,
        cookieName: COOKIE_NAME
      }),
    {
      code: "PERMISSIONS_REQUIRED"
    }
  );
});

/* --------------------------------------------------
   AUTHENTICATION TESTS
-------------------------------------------------- */

test("rejects requests without a session cookie", async () => {
  const { handler, calls } = createFixture();

  const result = await invoke(handler, {
    path: basePath(),
    token: null
  });

  assert.notEqual(result.statusCode, 200);
  assert.equal(result.body.success, false);
  assert.equal(calls.listRecoverableMigrations.length, 0);
});

test("rejects invalid sessions", async () => {
  const { handler, calls } = createFixture({
    invalidSession: true
  });

  const result = await invoke(handler, {
    path: basePath()
  });

  assert.notEqual(result.statusCode, 200);
  assert.equal(result.body.success, false);
  assert.equal(calls.projectAuthorization.length, 0);
});

test("uses authenticated identity instead of request identity", async () => {
  const { handler, calls } = createFixture();

  await invoke(handler, {
    path: `${basePath()}?userId=${OTHER_USER_ID}`
  });

  assert.equal(
    calls.projectAuthorization[0].userId,
    USER_ID
  );

  assert.notEqual(
    calls.projectAuthorization[0].userId,
    OTHER_USER_ID
  );
});

/* --------------------------------------------------
   PROJECT AUTHORIZATION TESTS
-------------------------------------------------- */

test("requires read permission to list recoverable migrations", async () => {
  const { handler, calls } = createFixture();

  await invoke(handler, {
    path: basePath()
  });

  assert.equal(
    calls.projectAuthorization[0].permission,
    READ_PERMISSION
  );
});

test("denies listing when project access is denied", async () => {
  const { handler, calls } = createFixture({
    denyAccess: true
  });

  const result = await invoke(handler, {
    path: basePath()
  });

  assert.equal(result.statusCode, 403);
  assert.equal(result.body.success, false);

  assert.equal(
    calls.listRecoverableMigrations.length,
    0
  );
});

test("uses the authenticated user and requested project when listing", async () => {
  const { handler, calls } = createFixture();

  const result = await invoke(handler, {
    path: basePath()
  });

  assert.equal(result.statusCode, 200);

  assert.deepEqual(
    calls.listRecoverableMigrations[0],
    {
      userId: USER_ID,
      projectId: PROJECT_ID
    }
  );
});

test("prevents access to a migration belonging to another project", async () => {
  const { handler } = createFixture({
    history: createHistory({
      projectId: OTHER_PROJECT_ID
    })
  });

  const result = await invoke(handler, {
    path: `${basePath()}/inspect/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 404);
  assert.equal(result.body.code, "HISTORY_NOT_FOUND");
});

/* --------------------------------------------------
   INSPECTION TESTS
-------------------------------------------------- */

test("inspects a migration using its authenticated owner", async () => {
  const { handler, calls } = createFixture();

  const result = await invoke(handler, {
    path: `${basePath()}/inspect/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);

  assert.deepEqual(
    calls.inspectMigration[0],
    {
      planId: PLAN_ID,
      userId: USER_ID
    }
  );
});

test("inspection requires read permission", async () => {
  const { handler, calls } = createFixture();

  await invoke(handler, {
    path: `${basePath()}/inspect/${PLAN_ID}`
  });

  assert.equal(
    calls.projectAuthorization[0].permission,
    READ_PERMISSION
  );
});

test("inspection does not execute reconciliation", async () => {
  const { handler, calls } = createFixture();

  await invoke(handler, {
    path: `${basePath()}/inspect/${PLAN_ID}`
  });

  assert.equal(calls.inspectMigration.length, 1);
  assert.equal(calls.reconcileMigration.length, 0);
});

/* --------------------------------------------------
   RECONCILIATION TESTS
-------------------------------------------------- */

test("reconciliation requires POST", async () => {
  const { handler, calls } = createFixture();

  const result = await invoke(handler, {
    method: "GET",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 404);
  assert.equal(calls.reconcileMigration.length, 0);
});

test("reconciliation requires recovery permission", async () => {
  const { handler, calls } = createFixture();

  const result = await invoke(handler, {
    method: "POST",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);

  assert.equal(
    calls.projectAuthorization[0].permission,
    RECOVERY_PERMISSION
  );
});

test("reconciliation uses the authenticated owner", async () => {
  const { handler, calls } = createFixture();

  await invoke(handler, {
    method: "POST",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.deepEqual(
    calls.reconcileMigration[0],
    {
      planId: PLAN_ID,
      userId: USER_ID
    }
  );
});

test("does not reconcile when project authorization fails", async () => {
  const { handler, calls } = createFixture({
    denyAccess: true
  });

  const result = await invoke(handler, {
    method: "POST",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 403);
  assert.equal(calls.reconcileMigration.length, 0);
});

test("does not reconcile a migration belonging to another project", async () => {
  const { handler, calls } = createFixture({
    history: createHistory({
      projectId: OTHER_PROJECT_ID
    })
  });

  const result = await invoke(handler, {
    method: "POST",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 404);
  assert.equal(calls.reconcileMigration.length, 0);
});

test("returns the reconciliation result", async () => {
  const expected = {
    planId: PLAN_ID,
    status: "COPIED_AND_VERIFIED",
    reconciled: true
  };

  const { handler } = createFixture({
    reconcileResult: expected
  });

  const result = await invoke(handler, {
    method: "POST",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.result, expected);
});

/* --------------------------------------------------
   VALIDATION AND ERROR TESTS
-------------------------------------------------- */

test("rejects unsupported HTTP methods", async () => {
  const { handler } = createFixture();

  const result = await invoke(handler, {
    method: "DELETE",
    path: basePath()
  });

  assert.equal(result.statusCode, 405);
  assert.equal(result.body.code, "METHOD_NOT_ALLOWED");
  assert.equal(result.headers.Allow, "GET, POST");
});

test("rejects unknown recovery endpoints", async () => {
  const { handler } = createFixture();

  const result = await invoke(handler, {
    path: "/api/database/unknown"
  });

  assert.equal(result.statusCode, 404);
  assert.equal(result.body.code, "ROUTE_NOT_FOUND");
});

test("rejects missing project identifiers", async () => {
  const { handler } = createFixture();

  const result = await invoke(handler, {
    path: "/api/database/projects//migration-recovery"
  });

  assert.equal(result.statusCode, 404);
});

test("sets no-store response headers", async () => {
  const { handler } = createFixture();

  const result = await invoke(handler, {
    path: basePath()
  });

  assert.equal(
    result.headers["Cache-Control"],
    "no-store"
  );

  assert.equal(
    result.headers["X-Content-Type-Options"],
    "nosniff"
  );
});

test("does not expose internal error messages", async () => {
  const error = new Error("Private database details");
  error.code = "INTERNAL_DATABASE_FAILURE";

  const { handler } = createFixture({
    inspectError: error
  });

  const result = await invoke(handler, {
    path: `${basePath()}/inspect/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 500);
  assert.equal(
    result.body.error,
    "Migration recovery operation failed."
  );

  assert.notEqual(
    result.body.error,
    "Private database details"
  );
});

test("returns a conflict for a recovery conflict", async () => {
  const error = new Error("Conflict");
  error.code = "NOT_RECOVERABLE";

  const { handler } = createFixture({
    reconcileError: error
  });

  const result = await invoke(handler, {
    method: "POST",
    path: `${basePath()}/reconcile/${PLAN_ID}`
  });

  assert.equal(result.statusCode, 409);
  assert.equal(result.body.code, "NOT_RECOVERABLE");
});
