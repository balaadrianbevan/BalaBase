
import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAuthorizationAudit
} from "./database-shard-migration-recovery-authorization-audit.js";

function fixture() {
  const request = {
    requestId: "request-1",
    requesterId: "owner-1",
    approverId: "reviewer-1",
    status: "CONSUMED"
  };

  const events = [
    {
      eventId: "event-1",
      requestId: "request-1",
      actorId: "owner-1",
      eventType: "REQUESTED",
      createdAt: "2026-12-17T10:00:00.000Z"
    },
    {
      eventId: "event-2",
      requestId: "request-1",
      actorId: "reviewer-1",
      eventType: "APPROVED",
      createdAt: "2026-12-17T10:01:00.000Z"
    },
    {
      eventId: "event-3",
      requestId: "request-1",
      actorId: "reviewer-1",
      eventType: "CONSUMED",
      createdAt: "2026-12-17T10:02:00.000Z"
    }
  ];

  const store = {
    getRequest: () => request,
    listEvents: () => events
  };

  const audit = new DatabaseShardMigrationRecoveryAuthorizationAudit({
    authorizationStore: store,
    authorizeRead: () => true
  });

  return { audit, request, events, store };
}

const scope = {
  requestId: "request-1",
  userId: "owner-1",
  projectId: "project-1",
  actorId: "auditor-1"
};

test("returns a validated audit trail", () => {
  const { audit } = fixture();
  const result = audit.getAuditTrail(scope);

  assert.equal(result.integrity.valid, true);
  assert.equal(result.integrity.eventCount, 3);
  assert.equal(result.integrity.consumed, true);
  assert.equal(result.readOnly, true);
});

test("denies unauthorized audit reads", () => {
  const { store } = fixture();

  const audit = new DatabaseShardMigrationRecoveryAuthorizationAudit({
    authorizationStore: store,
    authorizeRead: () => false
  });

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "AUDIT_READ_DENIED"
  );
});

test("requires a trusted authorization callback", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryAuthorizationAudit({
      authorizationStore: {
        getRequest() {},
        listEvents() {}
      }
    }),
    error => error.code === "READ_AUTHORIZATION_REQUIRED"
  );
});

test("rejects asynchronous authorization callbacks", () => {
  const { store } = fixture();

  const audit = new DatabaseShardMigrationRecoveryAuthorizationAudit({
    authorizationStore: store,
    authorizeRead: async () => true
  });

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "ASYNC_AUTHORIZATION_UNSUPPORTED"
  );
});

test("rejects missing requests", () => {
  const { store, audit } = fixture();
  store.getRequest = () => null;

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "REQUEST_NOT_FOUND"
  );
});

test("rejects duplicate event identifiers", () => {
  const { audit, events } = fixture();
  events[1].eventId = events[0].eventId;

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "AUDIT_DUPLICATE_EVENT"
  );
});

test("rejects consumption without approval", () => {
  const { audit, events } = fixture();
  events.splice(1, 1);

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "AUDIT_LIFECYCLE_INVALID"
  );
});

test("rejects approval by the requester", () => {
  const { audit, events } = fixture();
  events[1].actorId = "owner-1";

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "AUDIT_LIFECYCLE_INVALID"
  );
});

test("paginates events after validating the complete trail", () => {
  const { audit } = fixture();
  const result = audit.getAuditTrail({
    ...scope,
    page: 1,
    pageSize: 2
  });

  assert.equal(result.events.length, 2);
  assert.equal(result.pagination.totalEvents, 3);
  assert.equal(result.pagination.hasNextPage, true);
});

test("rejects excessive page sizes", () => {
  const { audit } = fixture();

  assert.throws(
    () => audit.getAuditTrail({ ...scope, pageSize: 101 }),
    error => error.code === "INVALID_PAGE_SIZE"
  );
});

test("closes the audit service", () => {
  const { audit } = fixture();
  audit.close();

  assert.throws(
    () => audit.getAuditTrail(scope),
    error => error.code === "SERVICE_CLOSED"
  );
});
