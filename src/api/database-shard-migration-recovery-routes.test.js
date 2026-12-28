
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY API TESTS
 * Module: Secure Recovery Routes and Audit Tests
 * Version: 1.2.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Required security dependencies.
 * - Authentication and trusted identity.
 * - Project-level permission enforcement.
 * - Tenant and project isolation.
 * - Migration inspection.
 * - Authorized reconciliation.
 * - Mandatory audit recording.
 * - Audit failure protection.
 * - Error handling and HTTP responses.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  createDatabaseShardMigrationRecoveryRoutes
} from "./database-shard-migration-recovery-routes.js";

import {
  PERMISSIONS
} from "../security/permissions.js";

import {
  BalaBaseSecurityContext,
  getTrustedUserId
} from "../security/security-context.js";

const USER_ID = "user-test-001";
const OTHER_USER_ID = "user-test-002";

const PROJECT_ID = "project-test-001";
const OTHER_PROJECT_ID = "project-test-002";

const PLAN_ID = "migration-plan-001";

const SESSION_TOKEN =
  "balabase-test-session-token-12345678901234567890";

const COOKIE_NAME = "balabase_session";

function createHistory(overrides = {}) {
  return {
    planId: PLAN_ID,
    userId: USER_ID,
    projectId: PROJECT_ID,
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    status:
      "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN",
    checksum: "test-checksum",
    ...overrides
  };
}

function createFixture(overrides = {}) {
  const calls = {
    authenticateSession: [],
    projectAuthorization: [],
    listRecoverableMigrations: [],
    inspectMigration: [],
    reconcileMigration: [],
    historyLookup: [],
    auditWrites: []
  };

  const auditEvents = [];

  const history = overrides.history === undefined
    ? createHistory()
    : overrides.history;

  const historyStore = {
    getByPlanId(planId, userId) {
      calls.historyLookup.push({
        planId,
        userId
      });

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

  const securityContext = new BalaBaseSecurityContext({
    async validateSession(token) {
      calls.authenticateSession.push(token);

      if (overrides.invalidSession) {
        const error = new Error("Invalid session");
        error.code = "INVALID_SESSION";
        throw error;
      }

      return {
        userId: USER_ID,
        expiresAt: Date.now() + 60_000
      };
    }
  });

  const projectAuthorization = {
    async requireAccess(input) {
      calls.projectAuthorization.push(input);

      if (overrides.denyAccess) {
        const error = new Error("Access denied");
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }

      if (overrides.authorizationError) {
        throw overrides.authorizationError;
      }

      if (
        getTrustedUserId(input.securityContext) !== USER_ID
      ) {
        const error = new Error("Invalid trusted identity");
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }

      return {
        authorized: true,
        userId: USER_ID,
        projectId: input.projectId,
        permission: input.permission
      };
    }
  };

  const auditWriter = {
    async write(event) {
      calls.auditWrites.push(event);
      auditEvents.push(event);

      if (overrides.auditError) {
        throw overrides.auditError;
      }

      return {
        id: `audit-${auditEvents.length}`,
        ...event
      };
    }
  };

  const recoveryAssessmentService = {
    async assess({ planId, userId, projectId, actorId }) {
      return {
        planId,
        userId,
        projectId,
        actorId,
        outcome: "UNKNOWN",
        assessmentOnly: true,
        recordsModified: false,
        routingChanged: false
      };
    }
  };

  const handler =
    createDatabaseShardMigrationRecoveryRoutes({
      recoveryManager,
      recoveryAssessmentService,
      securityContext,
      projectAuthorization,
      auditWriter,
      cookieName: COOKIE_NAME
    });

  return {
    handler,
    calls,
    auditEvents,
    history,
    recoveryManager,
    recoveryAssessmentService,
    securityContext,
    projectAuthorization,
    auditWriter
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
        cookie:
          `${COOKIE_NAME}=${encodeURIComponent(token)}`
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
  return (
    `/api/database/projects/${projectId}` +
    "/migration-recovery"
  );
}

/* --------------------------------------------------
   CONSTRUCTION TESTS
-------------------------------------------------- */

test(
  "requires a recovery manager",
  () => {
    assert.throws(
      () =>
        createDatabaseShardMigrationRecoveryRoutes({
          securityContext: {},
          projectAuthorization: {},
          auditWriter: {}
        }),
      {
        code: "RECOVERY_MANAGER_REQUIRED"
      }
    );
  }
);

test(
  "requires a trusted security context",
  () => {
    const fixture = createFixture();

    assert.throws(
      () =>
        createDatabaseShardMigrationRecoveryRoutes({
          recoveryManager: fixture.recoveryManager,
          recoveryAssessmentService: fixture.recoveryAssessmentService,
          securityContext: {},
          projectAuthorization:
            fixture.projectAuthorization,
          auditWriter: fixture.auditWriter
        }),
      {
        code: "SECURITY_CONTEXT_REQUIRED"
      }
    );
  }
);

test(
  "requires project authorization",
  () => {
    const fixture = createFixture();

    assert.throws(
      () =>
        createDatabaseShardMigrationRecoveryRoutes({
          recoveryManager: fixture.recoveryManager,
          recoveryAssessmentService: fixture.recoveryAssessmentService,
          securityContext: fixture.securityContext,
          projectAuthorization: {},
          auditWriter: fixture.auditWriter
        }),
      {
        code: "PROJECT_AUTHORIZATION_REQUIRED"
      }
    );
  }
);

test(
  "requires a persistent audit writer",
  () => {
    const fixture = createFixture();

    assert.throws(
      () =>
        createDatabaseShardMigrationRecoveryRoutes({
          recoveryManager: fixture.recoveryManager,
          recoveryAssessmentService: fixture.recoveryAssessmentService,
          securityContext: fixture.securityContext,
          projectAuthorization:
            fixture.projectAuthorization
        }),
      {
        code: "AUDIT_WRITER_REQUIRED"
      }
    );
  }
);

/* --------------------------------------------------
   AUTHENTICATION TESTS
-------------------------------------------------- */

test(
  "rejects requests without a session cookie",
  async () => {
    const { handler, calls } = createFixture();

    const result = await invoke(handler, {
      path: basePath(),
      token: null
    });

    assert.equal(result.statusCode, 401);
    assert.equal(result.body.success, false);

    assert.equal(
      calls.projectAuthorization.length,
      0
    );

    assert.equal(
      calls.listRecoverableMigrations.length,
      0
    );
  }
);

test(
  "rejects invalid sessions",
  async () => {
    const { handler, calls } = createFixture({
      invalidSession: true
    });

    const result = await invoke(handler, {
      path: basePath()
    });

    assert.equal(result.statusCode, 401);

    assert.equal(
      calls.projectAuthorization.length,
      0
    );
  }
);

test(
  "uses the authenticated identity rather than request identity",
  async () => {
    const { handler, calls } = createFixture();

    const result = await invoke(handler, {
      path:
        `${basePath()}?userId=${OTHER_USER_ID}`
    });

    assert.equal(result.statusCode, 200);

    const authorization =
      calls.projectAuthorization[0];

    assert.equal(
      getTrustedUserId(authorization.securityContext),
      USER_ID
    );

    assert.equal(
      getTrustedUserId(authorization.securityContext) ===
        OTHER_USER_ID,
      false
    );

    assert.equal(
      Object.hasOwn(authorization, "userId"),
      false
    );
  }
);

test(
  "rejects an invalid session cookie",
  async () => {
    const { handler, calls } = createFixture();

    const result = await invoke(handler, {
      path: basePath(),
      token: "short"
    });

    assert.equal(result.statusCode, 401);

    assert.equal(
      calls.projectAuthorization.length,
      0
    );
  }
);

/* --------------------------------------------------
   PROJECT AUTHORIZATION TESTS
-------------------------------------------------- */

test(
  "requires PROJECT_READ to list recoverable migrations",
  async () => {
    const { handler, calls } = createFixture();

    const result = await invoke(handler, {
      path: basePath()
    });

    assert.equal(result.statusCode, 200);

    assert.equal(
      calls.projectAuthorization[0].permission,
      PERMISSIONS.PROJECT_READ
    );
  }
);

test(
  "denies listing when project access is denied",
  async () => {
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
  }
);

test(
  "uses the authenticated user and requested project when listing",
  async () => {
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
  }
);

test(
  "does not list migrations when authorization service fails",
  async () => {
    const error = new Error("Authorization unavailable");
    error.code = "PERMISSION_CHECK_FAILED";

    const { handler, calls } = createFixture({
      authorizationError: error
    });

    const result = await invoke(handler, {
      path: basePath()
    });

    assert.equal(result.statusCode, 503);

    assert.equal(
      calls.listRecoverableMigrations.length,
      0
    );
  }
);

/* --------------------------------------------------
   PROJECT ISOLATION TESTS
-------------------------------------------------- */

test(
  "prevents inspection of a migration belonging to another project",
  async () => {
    const { handler, calls } = createFixture({
      history: createHistory({
        projectId: OTHER_PROJECT_ID
      })
    });

    const result = await invoke(handler, {
      path: `${basePath()}/inspect/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 404);

    assert.equal(
      calls.inspectMigration.length,
      0
    );
  }
);

test(
  "prevents reconciliation of another project's migration",
  async () => {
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

    assert.equal(
      calls.reconcileMigration.length,
      0
    );

    assert.equal(
      calls.auditWrites.length,
      0
    );
  }
);

/* --------------------------------------------------
   INSPECTION TESTS
-------------------------------------------------- */

test(
  "inspects a migration using its authenticated owner",
  async () => {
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
  }
);

test(
  "inspection requires PROJECT_READ",
  async () => {
    const { handler, calls } = createFixture();

    await invoke(handler, {
      path: `${basePath()}/inspect/${PLAN_ID}`
    });

    assert.equal(
      calls.projectAuthorization[0].permission,
      PERMISSIONS.PROJECT_READ
    );
  }
);

test(
  "inspection never executes reconciliation",
  async () => {
    const { handler, calls } = createFixture();

    await invoke(handler, {
      path: `${basePath()}/inspect/${PLAN_ID}`
    });

    assert.equal(
      calls.inspectMigration.length,
      1
    );

    assert.equal(
      calls.reconcileMigration.length,
      0
    );

    assert.equal(
      calls.auditWrites.length,
      0
    );
  }
);

/* --------------------------------------------------
   RECONCILIATION AUTHORIZATION TESTS
-------------------------------------------------- */

test(
  "reconciliation requires POST",
  async () => {
    const { handler, calls } = createFixture();

    const result = await invoke(handler, {
      method: "GET",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 404);

    assert.equal(
      calls.reconcileMigration.length,
      0
    );
  }
);

test(
  "reconciliation requires PROJECT_UPDATE",
  async () => {
    const { handler, calls } = createFixture();

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 200);

    assert.equal(
      calls.projectAuthorization[0].permission,
      PERMISSIONS.PROJECT_UPDATE
    );
  }
);

test(
  "reconciliation uses the authenticated owner",
  async () => {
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
  }
);

test(
  "does not reconcile when project authorization fails",
  async () => {
    const { handler, calls } = createFixture({
      denyAccess: true
    });

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 403);

    assert.equal(
      calls.reconcileMigration.length,
      0
    );

    assert.equal(
      calls.auditWrites.length,
      1
    );
    assert.equal(
      calls.auditWrites[0].eventType,
      "DATABASE_SHARD_MIGRATION_RECOVERY_DENIED"
    );
  }
);

/* --------------------------------------------------
   AUDIT TESTS
-------------------------------------------------- */

test(
  "records an authorized request before reconciliation",
  async () => {
    const { handler, calls, auditEvents } =
      createFixture();

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 200);

    assert.equal(auditEvents.length, 2);

    const requestedEvent = auditEvents.find(
      event => event.eventType ===
        "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED"
    );
    const succeededEvent = auditEvents.find(
      event => event.eventType ===
        "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED"
    );
    assert.ok(requestedEvent);
    assert.ok(succeededEvent);

    assert.equal(
      requestedEvent.actorUserId,
      USER_ID
    );

    assert.equal(
      requestedEvent.projectId,
      PROJECT_ID
    );

    assert.equal(
      requestedEvent.resourceId,
      PLAN_ID
    );

    assert.equal(
      requestedEvent.permission,
      PERMISSIONS.PROJECT_UPDATE
    );

    assert.equal(
      requestedEvent.decision,
      "AUTHORIZED"
    );

    assert.equal(
      calls.reconcileMigration.length,
      1
    );
  }
);

test(
  "writes the audit request before calling reconciliation",
  async () => {
    const order = [];

    const fixture = createFixture();

    fixture.auditWriter.write = async event => {
      order.push(event.eventType);
      fixture.auditEvents.push(event);
      return event;
    };

    fixture.recoveryManager.reconcileMigration =
      async () => {
        order.push("reconcile");

        return {
          planId: PLAN_ID,
          reconciled: true
        };
      };

    const handler =
      createDatabaseShardMigrationRecoveryRoutes({
        recoveryManager: fixture.recoveryManager,
        recoveryAssessmentService: fixture.recoveryAssessmentService,
        securityContext: fixture.securityContext,
        projectAuthorization:
          fixture.projectAuthorization,
        auditWriter: fixture.auditWriter,
        cookieName: COOKIE_NAME
      });

    await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.deepEqual(order, [
      "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
      "reconcile",
      "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED"
    ]);
  }
);

test(
  "does not reconcile when audit recording fails",
  async () => {
    const auditError = new Error("Audit database unavailable");

    const { handler, calls } = createFixture({
      auditError
    });

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 503);

    assert.equal(
      result.body.code,
      "AUDIT_WRITE_FAILED"
    );

    assert.equal(
      calls.reconcileMigration.length,
      0
    );
  }
);

test(
  "does not expose internal audit failure details",
  async () => {
    const auditError = new Error(
      "Private audit database connection details"
    );

    const { handler } = createFixture({
      auditError
    });

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 503);

    assert.notEqual(
      result.body.error,
      auditError.message
    );
  }
);

/* --------------------------------------------------
   RECONCILIATION RESULT AND ERROR TESTS
-------------------------------------------------- */

test(
  "returns the reconciliation result",
  async () => {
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
    assert.equal(result.body.success, true);

    assert.deepEqual(
      result.body.result,
      expected
    );
  }
);

test(
  "returns a conflict for a recovery conflict",
  async () => {
    const error = new Error("Conflict");
    error.code = "NOT_RECOVERABLE";

    const { handler, auditEvents } = createFixture({
      reconcileError: error
    });

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 409);

    assert.equal(
      result.body.code,
      "NOT_RECOVERABLE"
    );

    // The route records both the authorized request and failed outcome.
    assert.equal(auditEvents.length, 2);
    assert.ok(auditEvents.some(event =>
      event.eventType === "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED"
    ));
    assert.ok(auditEvents.some(event =>
      event.eventType === "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED"
    ));
  }
);

test(
  "does not expose internal reconciliation error messages",
  async () => {
    const error = new Error(
      "Private database implementation details"
    );

    error.code = "INTERNAL_DATABASE_FAILURE";

    const { handler } = createFixture({
      reconcileError: error
    });

    const result = await invoke(handler, {
      method: "POST",
      path: `${basePath()}/reconcile/${PLAN_ID}`
    });

    assert.equal(result.statusCode, 500);

    assert.equal(
      result.body.error,
      "Migration recovery operation failed."
    );

    assert.notEqual(
      result.body.error,
      error.message
    );
  }
);

/* --------------------------------------------------
   HTTP VALIDATION TESTS
-------------------------------------------------- */

test(
  "rejects unsupported HTTP methods",
  async () => {
    const { handler } = createFixture();

    const result = await invoke(handler, {
      method: "DELETE",
      path: basePath()
    });

    assert.equal(result.statusCode, 405);

    assert.equal(
      result.body.code,
      "METHOD_NOT_ALLOWED"
    );

    assert.equal(
      result.headers.Allow,
      "GET, POST"
    );
  }
);

test(
  "rejects unknown recovery endpoints",
  async () => {
    const { handler } = createFixture();

    const result = await invoke(handler, {
      path: "/api/database/unknown"
    });

    assert.equal(result.statusCode, 404);

    assert.equal(
      result.body.code,
      "ROUTE_NOT_FOUND"
    );
  }
);

test(
  "rejects missing project identifiers",
  async () => {
    const { handler } = createFixture();

    const result = await invoke(handler, {
      path:
        "/api/database/projects//migration-recovery"
    });

    assert.equal(result.statusCode, 404);
  }
);

test(
  "rejects malformed project identifiers",
  async () => {
    const { handler } = createFixture();

    const result = await invoke(handler, {
      path:
        `${basePath("%E0%A4%A")}`
    });

    assert.equal(result.statusCode, 400);
  }
);

test(
  "sets no-store response headers",
  async () => {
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

    assert.equal(
      result.headers["Content-Type"],
      "application/json; charset=utf-8"
    );
  }
);
