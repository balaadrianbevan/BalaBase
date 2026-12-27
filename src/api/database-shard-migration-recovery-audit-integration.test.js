
/*
 * BALABASE RECOVERY AUDIT INTEGRATION TESTS
 * Module: Recovery Routes and Persistent Audit Store
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Verifies:
 * - Real SQLite audit-store integration.
 * - REQUESTED and SUCCEEDED event persistence.
 * - REQUESTED and FAILED event persistence.
 * - Audit failure handling.
 * - Project and actor isolation.
 * - Recovery results are not misrepresented.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseShardMigrationRecoveryAuditStore
} from "../storage/database-shard-migration-recovery-audit-store.js";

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

const USER_ID = "integration-user-001";
const PROJECT_ID = "integration-project-001";
const PLAN_ID = "integration-plan-001";
const COOKIE_NAME = "balabase_session";

const TOKEN =
  "balabase-integration-session-token-123456789";

function createIntegration(t, options = {}) {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-recovery-integration-")
  );

  const databasePath = join(
    directory,
    "audit.sqlite"
  );

  const auditStore =
    new DatabaseShardMigrationRecoveryAuditStore({
      databasePath
    });

  t.after(() => {
    try {
      auditStore.close();
    } catch {
      // Already closed.
    }

    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  const history = {
    planId: PLAN_ID,
    userId: USER_ID,
    projectId: PROJECT_ID,
    status:
      "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  };

  const calls = {
    reconcile: 0,
    inspect: 0
  };

  const recoveryManager = {
    historyStore: {
      getByPlanId(planId, userId) {
        if (
          planId !== PLAN_ID ||
          userId !== USER_ID
        ) {
          return null;
        }

        return history;
      }
    },

    listRecoverableMigrations(userId, projectId) {
      if (
        userId !== USER_ID ||
        projectId !== PROJECT_ID
      ) {
        return [];
      }

      return [history];
    },

    async inspectMigration() {
      calls.inspect += 1;

      return {
        planId: PLAN_ID,
        evidence: "VERIFIED"
      };
    },

    async reconcileMigration() {
      calls.reconcile += 1;

      if (options.reconcileError) {
        throw options.reconcileError;
      }

      return {
        planId: PLAN_ID,
        status: "COPIED_AND_VERIFIED",
        reconciled: true
      };
    }
  };

  const securityContext = new BalaBaseSecurityContext({
    async validateSession(token) {
      if (token !== TOKEN) {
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
    async requireAccess({
      securityContext: context,
      projectId,
      permission
    }) {
      if (
        !context ||
        getTrustedUserId(context) !== USER_ID ||
        projectId !== PROJECT_ID ||
        ![
          PERMISSIONS.PROJECT_READ,
          PERMISSIONS.PROJECT_UPDATE
        ].includes(permission)
      ) {
        const error = new Error("Access denied");
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }

      return {
        authorized: true,
        userId: USER_ID,
        projectId
      };
    }
  };

  const recoveryAssessmentService = {
    async assess({ planId, userId, projectId, actorId }) {
      assert.equal(planId, PLAN_ID);
      assert.equal(userId, USER_ID);
      assert.equal(projectId, PROJECT_ID);
      assert.equal(actorId, USER_ID);

      return {
        planId,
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
      auditWriter: options.auditWriter || auditStore,
      cookieName: COOKIE_NAME
    });

  return {
    handler,
    auditStore,
    calls,
    directory
  };
}

async function request(
  handler,
  method = "POST"
) {
  const responseHeaders = {};
  let statusCode;
  let responseBody = "";

  const req = {
    method,
    url:
      `/api/database/projects/${PROJECT_ID}` +
      `/migration-recovery/reconcile/${PLAN_ID}`,
    headers: {
      cookie: `${COOKIE_NAME}=${encodeURIComponent(TOKEN)}`
    }
  };

  const res = {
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

  await handler(req, res);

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

function getEvents(auditStore) {
  return auditStore.listByProject(
    USER_ID,
    PROJECT_ID,
    {
      limit: 100,
      offset: 0
    }
  );
}

test(
  "successful recovery persists REQUESTED and SUCCEEDED events",
  async t => {
    const {
      handler,
      auditStore,
      calls
    } = createIntegration(t);

    const result = await request(handler);

    assert.equal(result.statusCode, 200);
    assert.equal(result.body.success, true);
    assert.equal(
      result.body.outcomeAuditRecorded,
      true
    );

    assert.equal(calls.reconcile, 1);

    const events = getEvents(auditStore);

    assert.equal(events.length, 2);

    assert.deepEqual(
      events.map(event => event.eventType).sort(),
      [
        "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
        "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED"
      ].sort()
    );

    const requested = events.find(
      event =>
        event.eventType ===
        "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED"
    );

    const succeeded = events.find(
      event =>
        event.eventType ===
        "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED"
    );

    assert.equal(requested.actorUserId, USER_ID);
    assert.equal(requested.projectId, PROJECT_ID);
    assert.equal(requested.resourceId, PLAN_ID);
    assert.equal(requested.decision, "AUTHORIZED");
    assert.equal(requested.outcome, "REQUESTED");

    assert.equal(succeeded.actorUserId, USER_ID);
    assert.equal(succeeded.projectId, PROJECT_ID);
    assert.equal(succeeded.resourceId, PLAN_ID);
    assert.equal(succeeded.decision, "AUTHORIZED");
    assert.equal(succeeded.outcome, "SUCCEEDED");
  }
);

test(
  "failed recovery persists REQUESTED and FAILED events",
  async t => {
    const recoveryError = new Error(
      "Recovery could not be completed"
    );

    recoveryError.code = "NOT_RECOVERABLE";

    const {
      handler,
      auditStore,
      calls
    } = createIntegration(t, {
      reconcileError: recoveryError
    });

    const result = await request(handler);

    assert.equal(result.statusCode, 409);
    assert.equal(result.body.success, false);

    assert.equal(calls.reconcile, 1);

    const events = getEvents(auditStore);

    assert.equal(events.length, 2);

    const requested = events.find(
      event =>
        event.eventType ===
        "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED"
    );

    const failed = events.find(
      event =>
        event.eventType ===
        "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED"
    );

    assert.ok(requested);
    assert.ok(failed);

    assert.equal(requested.outcome, "REQUESTED");
    assert.equal(failed.outcome, "FAILED");

    assert.equal(
      failed.errorCode,
      "NOT_RECOVERABLE"
    );

    assert.equal(failed.actorUserId, USER_ID);
    assert.equal(failed.projectId, PROJECT_ID);
    assert.equal(failed.resourceId, PLAN_ID);
  }
);

test(
  "does not reconcile when the initial audit write fails",
  async t => {
    const failingAuditWriter = {
      async write() {
        throw new Error("Audit storage unavailable");
      }
    };

    const {
      handler,
      auditStore,
      calls
    } = createIntegration(t, {
      auditWriter: failingAuditWriter
    });

    const result = await request(handler);

    assert.equal(result.statusCode, 503);

    assert.equal(
      result.body.code,
      "AUDIT_WRITE_FAILED"
    );

    assert.equal(calls.reconcile, 0);

    assert.equal(
      getEvents(auditStore).length,
      0
    );
  }
);

test(
  "does not misrepresent successful recovery when final audit fails",
  async t => {
    let writeCount = 0;

    const {
      handler,
      calls
    } = createIntegration(t, {
      auditWriter: {
        async write(event) {
          writeCount += 1;

          if (
            event.eventType ===
            "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED"
          ) {
            throw new Error(
              "Final audit write unavailable"
            );
          }

          return {
            id: `test-audit-${writeCount}`,
            ...event
          };
        }
      }
    });

    const result = await request(handler);

    assert.equal(result.statusCode, 200);
    assert.equal(result.body.success, true);

    assert.equal(
      result.body.outcomeAuditRecorded,
      false
    );

    assert.ok(result.body.auditWarning);

    assert.equal(calls.reconcile, 1);
    assert.equal(writeCount, 2);
  }
);

test(
  "persists audit events after database reopening",
  async t => {
    const {
      handler,
      auditStore,
      directory
    } = createIntegration(t);

    const result = await request(handler);

    assert.equal(result.statusCode, 200);

    const before = getEvents(auditStore);

    assert.equal(before.length, 2);

    const databasePath = join(
      directory,
      "audit.sqlite"
    );

    auditStore.close();

    const reopened =
      new DatabaseShardMigrationRecoveryAuditStore({
        databasePath
      });

    t.after(() => reopened.close());

    const after = getEvents(reopened);

    assert.equal(after.length, 2);

    assert.deepEqual(
      after.map(event => event.eventType),
      before.map(event => event.eventType)
    );
  }
);

test(
  "does not allow another actor to retrieve project audit records",
  async t => {
    const {
      handler,
      auditStore
    } = createIntegration(t);

    await request(handler);

    assert.equal(
      auditStore.listByProject(
        "another-user",
        PROJECT_ID
      ).length,
      0
    );
  }
);

test(
  "inspection does not execute reconciliation",
  async t => {
    const {
      handler,
      calls
    } = createIntegration(t);

    const headers = {
      cookie: `${COOKIE_NAME}=${encodeURIComponent(TOKEN)}`
    };

    const req = {
      method: "GET",
      url:
        `/api/database/projects/${PROJECT_ID}` +
        `/migration-recovery/inspect/${PLAN_ID}`,
      headers
    };

    let statusCode;
    let responseBody = "";

    const res = {
      writeHead(status) {
        statusCode = status;
      },

      setHeader() {},

      end(body = "") {
        responseBody = body;
      }
    };

    await handler(req, res);

    assert.equal(statusCode, 200);
    assert.equal(calls.inspect, 1);
    assert.equal(calls.reconcile, 0);

    assert.deepEqual(
      JSON.parse(responseBody),
      {
        success: true,
        result: {
          planId: PLAN_ID,
          evidence: "VERIFIED"
        }
      }
    );
  }
);
