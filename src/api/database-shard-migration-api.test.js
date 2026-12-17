
/*
 * BALABASE DATABASE SHARD MIGRATION API TESTS
 * Module: Migration API Security and Route Tests
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Session authentication.
 * - Origin validation.
 * - Project authorization.
 * - Ownership checks before execution.
 * - Ownership checks before cancellation.
 * - Migration planning.
 * - Migration history retrieval.
 * - Audit event compatibility.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";

import {
  createDatabaseShardMigrationApi
} from "./database-shard-migration-api.js";

import { PERMISSIONS } from "../security/permissions.js";

const ALLOWED_ORIGIN = "https://balabase.example";
const TOKEN = "test-session-token-12345678901234567890";

function createResponse() {
  return {
    statusCode: null,
    headers: {},
    body: "",
    headersSent: false,
    writableEnded: false,

    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = headers;
      this.headersSent = true;
    },

    setHeader(name, value) {
      this.headers[name] = value;
    },

    end(body = "") {
      this.body = body;
      this.writableEnded = true;
    }
  };
}

function createRequest({
  method = "GET",
  url = "/api/database/projects/project-1/migrations",
  body = null,
  origin = ALLOWED_ORIGIN,
  cookie = `balabase_session=${TOKEN}`
} = {}) {
  const stream = body === null
    ? Readable.from([])
    : Readable.from([
        Buffer.from(JSON.stringify(body), "utf8")
      ]);

  stream.method = method;
  stream.url = url;
  stream.headers = {
    cookie,
    ...(origin === null ? {} : { origin }),
    ...(body === null
      ? {}
      : { "content-type": "application/json" })
  };

  return stream;
}

function createTestEnvironment(overrides = {}) {
  const calls = {
    authenticated: 0,
    authorized: [],
    plans: 0,
    executions: 0,
    cancellations: 0,
    histories: 0,
    lists: 0,
    counts: 0,
    audits: []
  };

  const integration = {
    async planMigration(input) {
      calls.plans++;

      return {
        plan: {
          planId: "plan-1",
          projectId: input.projectId,
          destinationShardId: input.destinationShardId
        },
        history: {
          planId: "plan-1",
          userId: input.userId,
          projectId: input.projectId,
          status: "PLANNED"
        }
      };
    },

    async executeMigration(planId, userId) {
      calls.executions++;

      return {
        result: {
          planId,
          success: true
        },
        history: {
          planId,
          userId,
          projectId: "project-1",
          status: "COPIED_AND_VERIFIED"
        }
      };
    },

    async cancelMigration(planId, userId) {
      calls.cancellations++;

      return {
        history: {
          planId,
          userId,
          projectId: "project-1",
          status: "CANCELLED"
        }
      };
    },

    async getMigrationHistory(planId, userId) {
      calls.histories++;

      return {
        planId,
        userId,
        projectId: "project-1",
        status: "PLANNED"
      };
    },

    async listProjectHistory() {
      calls.lists++;
      return [];
    },

    async countProjectHistory() {
      calls.counts++;
      return 0;
    }
  };

  const securityContext = {
    async authenticateSession(token) {
      calls.authenticated++;

      assert.equal(token, TOKEN);

      return {
        uid: "user-1",
        verified: true
      };
    }
  };

  const projectAuthorization = {
    async requireAccess(input) {
      calls.authorized.push(input);

      if (overrides.authorizationError) {
        throw overrides.authorizationError;
      }

      return {
        authorized: true,
        userId: "user-1",
        projectId: input.projectId
      };
    }
  };

  const auditWriter = {
    async write(event) {
      calls.audits.push(event);

      if (overrides.auditError) {
        throw overrides.auditError;
      }

      assert.equal(typeof event.actorUserId, "string");
      assert.equal(typeof event.projectId, "string");
      assert.equal(typeof event.resourceId, "string");

      assert.ok(event.resourceId.length > 0);

      assert.ok([
        "AUTHORIZED",
        "DENIED"
      ].includes(event.decision));

      assert.ok([
        "REQUESTED",
        "SUCCEEDED",
        "FAILED",
        "DENIED",
        "UNKNOWN"
      ].includes(event.outcome));

      return event;
    }
  };

  const handler = createDatabaseShardMigrationApi({
    migrationIntegration: integration,
    securityContext,
    projectAuthorization,
    auditWriter,
    allowedOrigin: ALLOWED_ORIGIN
  });

  return {
    handler,
    calls,
    integration
  };
}

async function invoke(handler, requestOptions = {}) {
  const request = createRequest(requestOptions);
  const response = createResponse();

  await handler(request, response);

  return {
    status: response.statusCode,
    headers: response.headers,
    body: response.body
      ? JSON.parse(response.body)
      : null
  };
}

test("API requires a configured allowed Origin", () => {
  assert.throws(
    () => createDatabaseShardMigrationApi({
      migrationIntegration: {},
      securityContext: {},
      projectAuthorization: {},
      auditWriter: {}
    }),
    {
      code: "MIGRATION_INTEGRATION_REQUIRED"
    }
  );
});

test("Rejects POST requests with a missing or invalid Origin", async () => {
  const { handler, calls } = createTestEnvironment();

  const result = await invoke(handler, {
    method: "POST",
    body: {
      destinationShardId: "shard-2"
    },
    origin: "https://attacker.example"
  });

  assert.equal(result.status, 403);
  assert.equal(calls.authenticated, 0);
  assert.equal(calls.plans, 0);
});

test("Rejects requests without a valid session cookie", async () => {
  const { handler, calls } = createTestEnvironment();

  const result = await invoke(handler, {
    method: "GET",
    cookie: null
  });

  assert.equal(result.status, 401);
  assert.equal(calls.authorized.length, 0);
});

test("Rejects project authorization failures", async () => {
  const { handler, calls } = createTestEnvironment({
    authorizationError: Object.assign(
      new Error("Denied"),
      { code: "PROJECT_ACCESS_DENIED" }
    )
  });

  const result = await invoke(handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations/plan-1/execute"
  });

  assert.equal(result.status, 403);
  assert.equal(calls.executions, 0);
});

test("Rejects execution when history belongs to another project", async () => {
  const { handler, calls } = createTestEnvironment();

  callsBefore = calls.executions;

  const original = calls;

  const environment = createTestEnvironment();
  environment.integration.getMigrationHistory = async (
    planId,
    userId
  ) => ({
    planId,
    userId,
    projectId: "different-project",
    status: "PLANNED"
  });

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations/plan-1/execute"
  });

  assert.equal(result.status, 404);
  assert.equal(environment.calls.executions, 0);
});

test("Rejects cancellation when history belongs to another project", async () => {
  const environment = createTestEnvironment();

  environment.integration.getMigrationHistory = async (
    planId,
    userId
  ) => ({
    planId,
    userId,
    projectId: "different-project",
    status: "PLANNED"
  });

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations/plan-1/cancel"
  });

  assert.equal(result.status, 404);
  assert.equal(environment.calls.cancellations, 0);
});

test("Creates a migration plan and writes compatible audit events", async () => {
  const environment = createTestEnvironment();

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations",
    body: {
      destinationShardId: "shard-2"
    }
  });

  assert.equal(result.status, 201);
  assert.equal(result.body.success, true);
  assert.equal(result.body.plan.planId, "plan-1");

  assert.equal(environment.calls.plans, 1);

  assert.ok(
    environment.calls.audits.length >= 2
  );

  for (const event of environment.calls.audits) {
    assert.ok(event.resourceId);
    assert.ok(event.actorUserId);
    assert.ok(event.projectId);
  }
});

test("Executes an owned migration only after ownership verification", async () => {
  const environment = createTestEnvironment();

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations/plan-1/execute"
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);

  assert.equal(environment.calls.histories, 1);
  assert.equal(environment.calls.executions, 1);

  assert.ok(
    environment.calls.audits.some(
      event =>
        event.eventType === "DATABASE_SHARD_MIGRATION_EXECUTE" &&
        event.outcome === "SUCCEEDED"
    )
  );
});

test("Cancels an owned migration only after ownership verification", async () => {
  const environment = createTestEnvironment();

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations/plan-1/cancel"
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);

  assert.equal(environment.calls.histories, 1);
  assert.equal(environment.calls.cancellations, 1);
});

test("Lists project migration history with pagination", async () => {
  const environment = createTestEnvironment();

  const result = await invoke(environment.handler, {
    method: "GET",
    url: "/api/database/projects/project-1/migrations?limit=10&offset=0"
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.total, 0);

  assert.equal(environment.calls.lists, 1);
  assert.equal(environment.calls.counts, 1);
});

test("Rejects unsupported migration request fields", async () => {
  const environment = createTestEnvironment();

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations",
    body: {
      destinationShardId: "shard-2",
      deleteSource: true
    }
  });

  assert.equal(result.status, 400);
  assert.equal(environment.calls.plans, 0);
});

test("Audit failures prevent migration execution", async () => {
  const environment = createTestEnvironment({
    auditError: new Error("Audit storage unavailable")
  });

  const result = await invoke(environment.handler, {
    method: "POST",
    url: "/api/database/projects/project-1/migrations/plan-1/execute"
  });

  assert.equal(result.status, 503);
  assert.equal(environment.calls.executions, 0);
});

test("Reads one owned migration history record", async () => {
  const environment = createTestEnvironment();

  const result = await invoke(environment.handler, {
    method: "GET",
    url: "/api/database/projects/project-1/migrations/plan-1"
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.history.planId, "plan-1");
});

test("Uses the correct project permissions", async () => {
  const environment = createTestEnvironment();

  await invoke(environment.handler, {
    method: "GET"
  });

  assert.equal(
    environment.calls.authorized[0].permission,
    PERMISSIONS.PROJECT_READ
  );

  await invoke(environment.handler, {
    method: "POST",
    body: {
      destinationShardId: "shard-2"
    }
  });

  assert.equal(
    environment.calls.authorized[1].permission,
    PERMISSIONS.PROJECT_UPDATE
  );
});
