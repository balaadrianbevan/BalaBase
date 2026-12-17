
import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditExport
} from "./database-shard-migration-recovery-authorization-audit-export.js";

function createAuditTrail() {
  return {
    request: {
      requestId: "request-1",
      requesterId: "owner-1",
      status: "CONSUMED"
    },
    integrity: {
      valid: true,
      eventCount: 3
    },
    pagination: {
      page: 1,
      pageSize: 25,
      totalEvents: 3,
      totalPages: 1,
      hasNextPage: false
    },
    events: [
      { eventId: "event-1", eventType: "REQUESTED" },
      { eventId: "event-2", eventType: "APPROVED" },
      { eventId: "event-3", eventType: "CONSUMED" }
    ],
    readOnly: true,
    migrationExecutionAuthorized: false,
    sourceDeletionAuthorized: false,
    routingChangeAuthorized: false
  };
}

test("creates an export with a SHA-256 digest", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();
  const result = service.create(createAuditTrail());

  assert.equal(result.formatVersion, 1);
  assert.equal(result.integrity.algorithm, "SHA-256");
  assert.match(result.integrity.digest, /^[a-f0-9]{64}$/);
});

test("verifies a valid export", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();
  const exported = service.create(createAuditTrail());

  assert.deepEqual(service.verify(exported), {
    valid: true,
    reason: "DIGEST_MATCH"
  });
});

test("detects modified export data", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();
  const exported = service.create(createAuditTrail());

  const modified = {
    ...exported,
    auditTrail: {
      ...exported.auditTrail,
      request: {
        ...exported.auditTrail.request,
        status: "APPROVED"
      }
    }
  };

  assert.equal(service.verify(modified).valid, false);
  assert.equal(service.verify(modified).reason, "DIGEST_MISMATCH");
});

test("rejects an unvalidated audit trail", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();

  assert.throws(
    () => service.create({
      readOnly: true,
      integrity: { valid: false },
      events: []
    }),
    error => error.code === "UNVALIDATED_AUDIT_TRAIL"
  );
});

test("rejects an invalid export format", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();

  assert.equal(
    service.verify({ format: "OTHER", formatVersion: 1 }).valid,
    false
  );
});

test("serializes a verified export as JSON", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();
  const exported = service.create(createAuditTrail());

  const serialized = service.serialize(exported);
  const parsed = JSON.parse(serialized);

  assert.equal(parsed.format, "BALABASE_RECOVERY_AUTHORIZATION_AUDIT");
  assert.equal(parsed.integrity.digest, exported.integrity.digest);
});

test("does not authorize migration execution in exported data", () => {
  const service = new DatabaseShardMigrationRecoveryAuthorizationAuditExport();
  const exported = service.create(createAuditTrail());

  assert.equal(exported.auditTrail.migrationExecutionAuthorized, false);
  assert.equal(exported.auditTrail.sourceDeletionAuthorized, false);
  assert.equal(exported.auditTrail.routingChangeAuthorized, false);
});
