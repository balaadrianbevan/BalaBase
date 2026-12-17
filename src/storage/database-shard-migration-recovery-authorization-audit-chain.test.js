
/*
 * BALABASE RECOVERY AUDIT HASH CHAIN TESTS
 * Version: 1.3.0
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChain
} from "./database-shard-migration-recovery-authorization-audit-chain.js";

function events() {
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

const chain = new DatabaseShardMigrationRecoveryAuthorizationAuditChain();

test("1. creates a valid audit chain", () => {
  assert.equal(chain.verify(chain.create(events())).valid, true);
});

test("2. records the event count", () => {
  assert.equal(chain.create(events()).eventCount, 3);
});

test("3. uses SHA-256", () => {
  assert.equal(chain.create(events()).algorithm, "SHA-256");
});

test("4. identifies the chain format", () => {
  assert.equal(
    chain.create(events()).format,
    "BALABASE_RECOVERY_AUDIT_CHAIN"
  );
});

test("5. starts with a genesis link", () => {
  assert.equal(
    chain.create(events()).entries[0].previousHash,
    "GENESIS"
  );
});

test("6. links consecutive events", () => {
  const result = chain.create(events());
  assert.equal(
    result.entries[1].previousHash,
    result.entries[0].hash
  );
});

test("7. rejects an empty event list", () => {
  assert.throws(() => chain.create([]));
});

test("8. rejects events from different requests", () => {
  const input = events();
  input[1].requestId = "another-request";
  assert.throws(() => chain.create(input));
});

test("9. rejects duplicate event IDs", () => {
  const input = events();
  input[1].eventId = input[0].eventId;
  assert.throws(() => chain.create(input));
});

test("10. rejects an invalid timestamp", () => {
  const input = events();
  input[0].createdAt = "not-a-date";
  assert.throws(() => chain.create(input));
});

test("11. detects changed event data", () => {
  const result = structuredClone(chain.create(events()));
  result.entries[0].event.actorId = "changed";
  assert.equal(chain.verify(result).valid, false);
});

test("12. detects a changed head hash", () => {
  const result = structuredClone(chain.create(events()));
  result.headHash = "0".repeat(64);
  assert.equal(chain.verify(result).valid, false);
});
