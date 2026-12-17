
import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChain
} from "./database-shard-migration-recovery-authorization-audit-chain.js";

function createEvents() {
  return [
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
}

test("creates a SHA-256 audit hash chain", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const chain = service.create(createEvents());

  assert.equal(chain.algorithm, "SHA-256");
  assert.equal(chain.eventCount, 3);
  assert.equal(chain.entries.length, 3);
  assert.match(chain.headHash, /^[a-f0-9]{64}$/);
});

test("starts with the defined genesis hash", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const chain = service.create(createEvents());

  assert.equal(chain.entries[0].previousHash, "0".repeat(64));
});

test("links each event to the preceding event hash", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const chain = service.create(createEvents());

  assert.equal(chain.entries[1].previousHash, chain.entries[0].eventHash);
  assert.equal(chain.entries[2].previousHash, chain.entries[1].eventHash);
  assert.equal(chain.headHash, chain.entries[2].eventHash);
});

test("produces deterministic hashes for identical events", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const first = service.create(createEvents());
  const second = service.create(createEvents());

  assert.equal(first.headHash, second.headHash);
  assert.deepEqual(first.entries, second.entries);
});

test("does not mutate source events", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const events = createEvents();
  const original = structuredClone(events);

  service.create(events);

  assert.deepEqual(events, original);
});

test("rejects an empty event list", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  assert.throws(
    () => service.create([]),
    error => error.code === "INVALID_EVENTS"
  );
});

test("rejects duplicate event identifiers", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const events = createEvents();
  events[1].eventId = events[0].eventId;

  assert.throws(
    () => service.create(events),
    error => error.code === "DUPLICATE_EVENT"
  );
});

test("rejects events from different requests", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const events = createEvents();
  events[2].requestId = "another-request";

  assert.throws(
    () => service.create(events),
    error => error.code === "REQUEST_SCOPE_MISMATCH"
  );
});

test("rejects unordered timestamps", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const events = createEvents();
  events[2].createdAt = "2026-12-17T09:00:00.000Z";

  assert.throws(
    () => service.create(events),
    error => error.code === "EVENT_ORDER_INVALID"
  );
});

test("rejects missing required event fields", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const events = createEvents();
  delete events[1].actorId;

  assert.throws(
    () => service.create(events),
    error => error.code === "INVALID_EVENT"
  );
});

test("rejects unsupported values", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const events = createEvents();
  events[0].extra = () => true;

  assert.throws(
    () => service.create(events),
    error => error.code === "INVALID_EVENT_DATA"
  );
});

test("freezes the returned chain structure", () => {
  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

  const chain = service.create(createEvents());

  assert.equal(Object.isFrozen(chain), true);
  assert.equal(Object.isFrozen(chain.entries), true);
  assert.equal(Object.isFrozen(chain.entries[0]), true);
});
