import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreHttpHandler
} from "../../../src/storage/restore-runtime-integration/restore-http-handler.js";

function createResponse() {
  return {
    headersSent: false,
    writableEnded: false,
    status: null,
    headers: null,
    body: null,

    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
      this.headersSent = true;
    },

    end(body) {
      this.body = body;
      this.writableEnded = true;
    }
  };
}

function createHandler(overrides = {}) {
  const calls = {
    restore: 0,
    context: 0
  };

  const handler = new RestoreHttpHandler({
    runtime: {
      restore: async () => {
        calls.restore += 1;
        return { restored: true };
      }
    },

    bodyReader: {
      read: async () => ({
        backupPath: "/backups/database.sqlite",
        destinationPath: "/data/database.sqlite"
      })
    },

    requestValidator: {
      validate: (body) => body
    },

    routeMatcher: {
      match: () => ({ projectId: "project-1" })
    },

    contextResolver: {
      resolve: async () => {
        calls.context += 1;

        return {
          source: "trusted-server-context",
          principalId: "user-1",
          projectId: "project-1",
          action: "database:restore",
          resourceId: "database-1",
          operationId: "operation-1"
        };
      }
    },

    ...overrides
  });

  return { handler, calls };
}

test("executes restore through the runtime", async () => {
  const { handler, calls } = createHandler();
  const response = createResponse();

  const handled = await handler.handle({
    url: "/api/database/projects/project-1/restore",
    method: "POST",
    headers: {
      "content-type": "application/json"
    }
  }, response);

  assert.equal(handled, true);
  assert.equal(response.status, 200);
  assert.equal(calls.restore, 1);
  assert.equal(calls.context, 1);
});

test("rejects methods other than POST", async () => {
  const { handler, calls } = createHandler();
  const response = createResponse();

  await handler.handle({
    url: "/api/database/projects/project-1/restore",
    method: "GET",
    headers: {}
  }, response);

  assert.equal(response.status, 405);
  assert.equal(calls.restore, 0);
});

test("does not execute restore when trusted identity fails", async () => {
  const { handler, calls } = createHandler({
    contextResolver: {
      resolve: async () => {
        throw new Error("Authentication failed");
      }
    }
  });

  const response = createResponse();

  await handler.handle({
    url: "/api/database/projects/project-1/restore",
    method: "POST",
    headers: {
      "content-type": "application/json"
    }
  }, response);

  assert.equal(response.status, 403);
  assert.equal(calls.restore, 0);
});

test("passes the validated restore request into trusted context resolution", async () => {
  const restoreRequest = {
    snapshotId: "12345678-1234-1234-1234-123456789abc",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "a".repeat(64)
  };
  let received;
  const { handler } = createHandler({
    bodyReader: { read: async () => restoreRequest },
    contextResolver: {
      resolve: async (...args) => {
        received = args;
        return {
          source: "trusted-server-context",
          principalId: "user-1",
          projectId: "project-1",
          action: "database.restore",
          resourceId: "file-metadata:snapshot-1",
          operationId: "operation-1"
        };
      }
    }
  });
  const response = createResponse();
  await handler.handle({
    url: "/api/database/projects/project-1/restore",
    method: "POST",
    headers: { "content-type": "application/json" }
  }, response);
  assert.equal(received[2], restoreRequest);
  assert.equal(response.status, 200);
});

test("preserves explicit authentication HTTP status codes", async () => {
  const { handler, calls } = createHandler({
    contextResolver: {
      resolve: async () => {
        const error = new Error("Authentication is required.");
        error.status = 401;
        throw error;
      }
    }
  });
  const response = createResponse();
  await handler.handle({
    url: "/api/database/projects/project-1/restore",
    method: "POST",
    headers: { "content-type": "application/json" }
  }, response);
  assert.equal(response.status, 401);
  assert.equal(calls.restore, 0);
});

test("does not handle unrelated routes", async () => {
  const { handler, calls } = createHandler({
    routeMatcher: {
      match: () => null
    }
  });

  const response = createResponse();

  const handled = await handler.handle({
    url: "/api/database/projects/project-1",
    method: "GET",
    headers: {}
  }, response);

  assert.equal(handled, false);
  assert.equal(calls.restore, 0);
});
