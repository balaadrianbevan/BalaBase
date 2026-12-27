import test from "node:test";
import assert from "node:assert/strict";
import { RestoreTrustedContextResolver } from "../../../src/storage/restore-runtime-integration/restore-trusted-context-resolver.js";

test("passes validated restore metadata to the trusted identity resolver", async () => {
  const securityContext = Object.freeze({ trusted: true });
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
    snapshotId: "snapshot-1",
    databaseBackupKey: "database/file-metadata/backup.sqlite",
    databaseBackupSha256: "a".repeat(64)
  };
  const result = await resolver.resolve(request, "project-1", restoreRequest);
  assert.equal(received.request, request);
  assert.equal(received.projectId, "project-1");
  assert.equal(received.restoreRequest, restoreRequest);
  assert.equal(result.securityContext, securityContext);
  assert.equal(result.action, "database.restore");
  assert.equal(result.resourceId, "file-metadata:snapshot-1");
  assert.equal(result.operatorReference, "restore-http:operation-1");
});

test("rejects an identity without an opaque trusted security context", async () => {
  const resolver = new RestoreTrustedContextResolver({
    identityResolver: async () => ({
      principalId: "user-1",
      projectId: "project-1",
      resourceId: "file-metadata:snapshot-1",
      operatorReference: "restore-http:operation-1"
    })
  });
  await assert.rejects(
    resolver.resolve({}, "project-1", {}),
    /Trusted security context is required/
  );
});
