import test from "node:test";
import assert from "node:assert/strict";
import { createRemoteRestoreServerIntegration } from "./remote-restore-server-integration.js";

function response() {
  return {
    headersSent: false,
    writableEnded: false,
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers = {}) {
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
function request(method = "POST") {
  return {
    method,
    url: "/api/database/projects/project-1/restore",
    socket: { remoteAddress: "127.0.0.1" },
    headers: {}
  };
}

test("defaults remote restore to disabled and claims its route safely", async () => {
  let storageFactoryCalls = 0;
  const integration = createRemoteRestoreServerIntegration({
    env: {},
    storageFactory: {
      fromEnvironment() {
        storageFactoryCalls += 1;
        return null;
      }
    }
  });
  const res = response();
  assert.equal(integration.enabled, false);
  assert.equal(storageFactoryCalls, 0);
  assert.equal(await integration.registration.handle(request(), res), true);
  assert.equal(res.status, 503);
  assert.equal(JSON.parse(res.body).code, "REMOTE_RESTORE_DISABLED");
});

test("rejects malformed remote restore feature flags", () => {
  assert.throws(
    () => createRemoteRestoreServerIntegration({ env: { BALABASE_REMOTE_RESTORE_ENABLED: "yes" } }),
    /must be true or false/
  );
});

test("refuses remote restore without independently verified persistent storage", () => {
  let storageFactoryCalls = 0;
  assert.throws(
    () => createRemoteRestoreServerIntegration({
      env: { BALABASE_REMOTE_RESTORE_ENABLED: "true" },
      persistentStorageAssessment: { configured: true, mountVerified: false },
      storageFactory: {
        fromEnvironment() {
          storageFactoryCalls += 1;
          return {};
        }
      }
    }),
    /infrastructure-verified persistent data mount/
  );
  assert.equal(storageFactoryCalls, 0);
});

test("creates, starts, routes and closes an enabled runtime only after persistence verification", async () => {
  const calls = { storage: 0, create: 0, start: 0, handle: 0, close: 0 };
  const integration = createRemoteRestoreServerIntegration({
    env: {
      BALABASE_REMOTE_RESTORE_ENABLED: "true",
      BALABASE_RESTORE_AUTHORIZATION_DATABASE_PATH: "/persistent/restore-auth.sqlite",
      BALABASE_RESTORE_WORKSPACE_DIRECTORY: "/persistent/restore-workspaces"
    },
    persistentStorageAssessment: { configured: true, mountVerified: true },
    storageFactory: {
      fromEnvironment() {
        calls.storage += 1;
        return { getObject() {}, listObjects() {} };
      }
    },
    runtimeFactory: {
      create(options) {
        calls.create += 1;
        assert.equal(options.isPersistent, true);
        assert.equal(options.authorizationDatabasePath, "/persistent/restore-auth.sqlite");
        assert.equal(options.workspaceDirectory, "/persistent/restore-workspaces");
        return {
          async start() { calls.start += 1; },
          async handle(_request, res) {
            calls.handle += 1;
            res.writeHead(200);
            res.end(JSON.stringify({ success: true }));
          },
          async health() { return { healthy: true }; },
          async close() { calls.close += 1; }
        };
      }
    },
    securityContextAuthenticator: { authenticateSession() {} },
    projectAuthorization: { authorize() {} },
    allowedOrigin: "https://example.test",
    secureCookies: true
  });

  assert.equal(integration.enabled, true);
  assert.equal(calls.storage, 1);
  assert.equal(calls.create, 1);
  await integration.registration.start();
  const res = response();
  assert.equal(await integration.registration.handle(request(), res), true);
  assert.equal(res.status, 200);
  assert.equal(calls.handle, 1);
  assert.equal((await integration.registration.health()).healthy, true);
  await integration.registration.close();
  assert.equal(calls.start, 1);
  assert.equal(calls.close, 1);
});

test("rejects enabled restore requests without a trusted client address", async () => {
  const integration = createRemoteRestoreServerIntegration({
    env: { BALABASE_REMOTE_RESTORE_ENABLED: "true" },
    persistentStorageAssessment: { configured: true, mountVerified: true },
    storageFactory: { fromEnvironment: () => ({ getObject() {}, listObjects() {} }) },
    runtimeFactory: {
      create: () => ({
        async start() {},
        async handle() {},
        async health() { return { healthy: true }; },
        async close() {}
      })
    },
    securityContextAuthenticator: { authenticateSession() {} },
    projectAuthorization: { authorize() {} },
    allowedOrigin: "https://example.test",
    secureCookies: true
  });
  await integration.registration.start();
  const res = response();
  assert.equal(await integration.registration.handle({
    ...request(),
    socket: {}
  }, res), true);
  assert.equal(res.status, 503);
  assert.equal(JSON.parse(res.body).code, "RESTORE_RATE_LIMIT_UNAVAILABLE");
  await integration.registration.close();
});


test("closes newly created object storage when runtime construction fails", () => {
  let closeCalls = 0;
  const failure = new Error("runtime construction failed");
  assert.throws(
    () => createRemoteRestoreServerIntegration({
      env: { BALABASE_REMOTE_RESTORE_ENABLED: "true" },
      persistentStorageAssessment: { configured: true, mountVerified: true },
      storageFactory: {
        fromEnvironment() {
          return { close() { closeCalls += 1; } };
        }
      },
      runtimeFactory: {
        create() { throw failure; }
      },
      securityContextAuthenticator: { authenticateSession() {} },
      projectAuthorization: { authorize() {} },
      allowedOrigin: "https://example.test",
      secureCookies: true
    }),
    error => error === failure
  );
  assert.equal(closeCalls, 1);
});
