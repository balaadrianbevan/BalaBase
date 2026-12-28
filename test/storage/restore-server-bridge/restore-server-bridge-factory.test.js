import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { BalaBaseSecurityContext } from "../../../src/security/security-context.js";

import {
  RestoreServerBridgeFactory
} from "../../../src/storage/restore-server-bridge/restore-server-bridge-factory.js";

function responseMock() {
  return {
    headersSent: false,
    writableEnded: false,
    status: null,
    body: null,
    writeHead(status) {
      this.status = status;
      this.headersSent = true;
    },
    end(body) {
      this.body = body;
      this.writableEnded = true;
    }
  };
}

test("passes validated remote snapshot metadata through trusted project authorization", async () => {
  const authenticator = new BalaBaseSecurityContext({
    validateSession: async () => ({
      userId: "user-1",
      expiresAt: Date.now() + 60_000
    })
  });
  const securityContext = await authenticator.authenticateSession("s".repeat(32));
  const calls = {
    authorizeProject: null,
    resource: null,
    authorization: null,
    execution: null,
    audit: []
  };

  const bridge = RestoreServerBridgeFactory.create({
    allowedOrigin: "https://dashboard.example",
    authenticate: async () => ({
      principalId: "user-1",
      securityContext
    }),
    authorizeProject: async input => {
      calls.authorizeProject = input;
      return true;
    },
    resolveResourceId: async input => {
      calls.resource = input;
      return "file-metadata:" + input.restoreRequest.snapshotId;
    },
    authorizationLifecycle: {
      authorize: async input => {
        calls.authorization = input;
        return {
          authorizationId: "authorization-1",
          consumed: true
        };
      }
    },
    restoreExecutor: async (request, authorization) => {
      calls.execution = { request, authorization };
      return { success: true, cutoverPerformed: false };
    },
    auditRecorder: {
      record: async event => {
        calls.audit.push(event);
        return true;
      }
    },
    healthChecks: [async () => true]
  });

  await bridge.start();

  const restoreRequest = {
    snapshotId: "12345678-1234-1234-1234-123456789abc",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "a".repeat(64)
  };

  const request = Readable.from([
    Buffer.from(JSON.stringify(restoreRequest))
  ]);

  request.url = "/api/database/projects/project-1/restore";
  request.method = "POST";
  request.headers = {
    origin: "https://dashboard.example",
    "content-type": "application/json"
  };

  const response = responseMock();
  const handled = await bridge.handle(request, response);

  assert.equal(handled, true);
  assert.equal(response.status, 200);
  assert.equal(calls.resource.restoreRequest.snapshotId, restoreRequest.snapshotId);
  assert.equal(calls.authorizeProject.securityContext, securityContext);
  assert.equal(calls.authorization.securityContext, securityContext);
  assert.equal(calls.execution.request.databaseBackupSha256, "a".repeat(64));
  assert.equal(calls.execution.authorization.consumed, true);
  assert.equal(calls.audit.length, 2);

  await bridge.close();
});
