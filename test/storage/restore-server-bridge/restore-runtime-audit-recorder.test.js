import test from "node:test";
import assert from "node:assert/strict";

import {
  RestoreRuntimeAuditRecorder
} from "../../../src/storage/restore-server-bridge/restore-runtime-audit-recorder.js";

test("persists runtime audit events without opaque security contexts", async () => {
  let stored;
  const recorder = new RestoreRuntimeAuditRecorder({
    auditStore: {
      append: async event => {
        stored = event;
        return { sequence: 1 };
      }
    }
  });

  const result = await recorder.record({
    eventType: "restore.execution.completed",
    operationId: "operation-1",
    timestamp: 1766860000000,
    outcome: "succeeded",
    authorizationId: "authorization-1",
    principalId: "user-1",
    projectId: "project-1",
    evidenceReference: "workspace:restore-abc123",
    securityContext: { mustNotBePersisted: true }
  });

  assert.deepEqual(result, { sequence: 1 });
  assert.equal(stored.recordedAt, 1766860000000);
  assert.equal(stored.eventType, "restore.execution.completed");
  assert.equal(stored.operationId, "operation-1");
  assert.equal("securityContext" in stored, false);
});

test("rejects invalid event identifiers and timestamps", async () => {
  const recorder = new RestoreRuntimeAuditRecorder({
    auditStore: { append: async () => true }
  });

  await assert.rejects(
    recorder.record({
      eventType: "restore",
      operationId: "",
      timestamp: 1
    }),
    /operationId/
  );

  await assert.rejects(
    recorder.record({
      eventType: "restore",
      operationId: "operation-1",
      timestamp: -1
    }),
    /timestamp/
  );
});
