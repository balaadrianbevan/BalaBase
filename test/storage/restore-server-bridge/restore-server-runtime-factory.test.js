import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { BalaBaseSecurityContext } from "../../../src/security/security-context.js";
import { RestoreServerRuntimeFactory } from "../../../src/storage/restore-server-bridge/restore-server-runtime-factory.js";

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

function requestWithCookie(cookie = "") {
  const body = {
    snapshotId: "12345678-1234-1234-1234-123456789abc",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "a".repeat(64)
  };
  const request = Readable.from([Buffer.from(JSON.stringify(body))]);
  request.url = "/api/database/projects/project-1/restore";
  request.method = "POST";
  request.headers = {
    origin: "https://dashboard.example",
    "content-type": "application/json",
    ...(cookie ? { cookie } : {})
  };
  return request;
}

test("creates durable authorization state and denies missing or unauthorized sessions", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-restore-runtime-"));
  let listCalls = 0;
  let projectAuthorizationCalls = 0;
  let remoteGetCalls = 0;
  let storageCloseCalls = 0;

  const authenticator = new BalaBaseSecurityContext({
    validateSession: async token => token === "s".repeat(32)
      ? { userId: "user-1", expiresAt: Date.now() + 60_000 }
      : null
  });

  const runtime = RestoreServerRuntimeFactory.create({
    objectStorage: {
      listObjects: async () => {
        listCalls += 1;
        return { objects: [], isTruncated: false };
      },
      getObject: async () => {
        remoteGetCalls += 1;
        throw new Error("Remote restore must not run in this test");
      },
      close() {
        storageCloseCalls += 1;
      }
    },
    securityContextAuthenticator: authenticator,
    projectAuthorization: {
      authorize: async () => {
        projectAuthorizationCalls += 1;
        return {
          authorized: false,
          userId: "user-1",
          projectId: "project-1"
        };
      }
    },
    allowedOrigin: "https://dashboard.example",
    secureCookies: false,
    authorizationDatabasePath: join(root, "authorization.sqlite"),
    workspaceDirectory: join(root, "workspaces"),
    isProduction: false,
    isPersistent: false
  });

  try {
    await runtime.start();
    assert.equal(listCalls, 1);

    const unauthenticatedResponse = responseMock();
    await runtime.handle(requestWithCookie(), unauthenticatedResponse);
    assert.equal(unauthenticatedResponse.status, 401);
    assert.equal(projectAuthorizationCalls, 0);

    const deniedResponse = responseMock();
    await runtime.handle(
      requestWithCookie("balabase_session=" + "s".repeat(32)),
      deniedResponse
    );

    assert.equal(deniedResponse.status, 403);
    assert.equal(projectAuthorizationCalls, 1);
    assert.equal(remoteGetCalls, 0);
  } finally {
    await runtime.close();
    assert.equal(storageCloseCalls, 1);
    rmSync(root, { recursive: true, force: true });
  }
});

test("requires persistent authorization storage in production", () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-restore-prod-"));
  const authenticator = new BalaBaseSecurityContext({
    validateSession: async () => ({
      userId: "user-1",
      expiresAt: Date.now() + 60_000
    })
  });

  try {
    assert.throws(
      () => RestoreServerRuntimeFactory.create({
        objectStorage: {
          listObjects: async () => ({ objects: [] }),
          getObject: async () => ({ body: Buffer.alloc(0) })
        },
        securityContextAuthenticator: authenticator,
        projectAuthorization: { authorize: async () => ({ authorized: true }) },
        allowedOrigin: "https://dashboard.example",
        authorizationDatabasePath: join(root, "authorization.sqlite"),
        workspaceDirectory: join(root, "workspaces"),
        isProduction: true,
        isPersistent: false
      }),
      /requires a persistent authorization database/
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
