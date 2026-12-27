import test from "node:test";
import assert from "node:assert/strict";
import { BalaBaseSecurityContext } from "../../../src/security/security-context.js";
import { RestoreTrustedContextResolver } from "../../../src/storage/restore-runtime-integration/restore-trusted-context-resolver.js";

async function createTrustedContext(userId = "user-1") {
  const authenticator = new BalaBaseSecurityContext({
    validateSession: async () => ({
      userId,
      expiresAt: Date.now() + 60_000
    })
  });

  return authenticator.authenticateSession("s".repeat(32));
}

test("passes validated metadata with a genuine trusted session context", async () => {
  const securityContext = await createTrustedContext();
  let received;
  const resolver = new RestoreTrustedContextResolver({
    identityResolver: async (request, projectId, restoreRequest) => {
      received = { request, projectId, restoreRequest };
      return {
        principalId: "user-1",
        projectId,
        resourceId: "file-metadata:snapshot-1",
        securityContext,
        operatorReference: "restore-http:operation-1"
      };
    }
  });
  const request = { headers: {} };
  const restoreRequest = {
    snapshotId: "12345678-1234-1234-1234-123456789abc",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "a".repeat(64)
  };
  const result = await resolver.resolve(request, "project-1", restoreRequest);

  assert.equal(received.request, request);
  assert.equal(received.projectId, "project-1");
  assert.equal(received.restoreRequest, restoreRequest);
  assert.equal(result.securityContext, securityContext);
  assert.equal(result.principalId, "user-1");
  assert.equal(result.action, "database.restore");
  assert.equal(result.resourceId, "file-metadata:snapshot-1");
  assert.equal(result.operatorReference, "restore-http:operation-1");
});

test("rejects a fabricated security context", async () => {
  const resolver = new RestoreTrustedContextResolver({
    identityResolver: async () => ({
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "file-metadata:snapshot-1",
      securityContext: Object.freeze({ trusted: true }),
      operatorReference: "restore-http:operation-1"
    })
  });

  await assert.rejects(
    resolver.resolve({}, "project-1", {}),
    /genuine, unexpired trusted security context/
  );
});

test("rejects a principal that conflicts with the trusted session", async () => {
  const securityContext = await createTrustedContext("actual-user");
  const resolver = new RestoreTrustedContextResolver({
    identityResolver: async () => ({
      principalId: "different-user",
      projectId: "project-1",
      resourceId: "file-metadata:snapshot-1",
      securityContext,
      operatorReference: "restore-http:operation-1"
    })
  });

  await assert.rejects(
    resolver.resolve({}, "project-1", {}),
    /does not match the trusted session/
  );
});
