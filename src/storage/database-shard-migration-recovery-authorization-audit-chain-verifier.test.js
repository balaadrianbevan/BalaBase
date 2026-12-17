
/*
 * BALABASE INDEPENDENT RECOVERY AUDIT CHAIN VERIFIER TESTS
 * Version: 1.3.0
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChain
} from "./database-shard-migration-recovery-authorization-audit-chain.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier
} from "./database-shard-migration-recovery-authorization-audit-chain-verifier.js";

const builder = new DatabaseShardMigrationRecoveryAuthorizationAuditChain();
const verifier = new DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier();

function makeChain() {
  return builder.create([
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
  ]);
}

test("1. independently verifies a valid chain", () => {
  assert.equal(verifier.verify(makeChain()).valid, true);
});

test("2. reports independent verification success", () => {
  assert.equal(
    verifier.verify(makeChain()).reason,
    "INDEPENDENT_VERIFICATION_PASSED"
  );
});

test("3. reports the correct event count", () => {
  assert.equal(verifier.verify(makeChain()).eventCount, 3);
});

test("4. reports the request ID", () => {
  assert.equal(verifier.verify(makeChain()).requestId, "request-1");
});

test("5. declares verification read-only", () => {
  assert.equal(verifier.verify(makeChain()).readOnly, true);
});

test("6. rejects a missing chain", () => {
  assert.equal(verifier.verify(null).valid, false);
});

test("7. rejects an unsupported format", () => {
  const chain = structuredClone(makeChain());
  chain.format = "UNKNOWN";
  assert.equal(verifier.verify(chain).valid, false);
});

test("8. rejects an incorrect version", () => {
  const chain = structuredClone(makeChain());
  chain.version = 2;
  assert.equal(verifier.verify(chain).valid, false);
});

test("9. rejects a changed event", () => {
  const chain = structuredClone(makeChain());
  chain.entries[0].event.actorId = "tampered";
  assert.equal(verifier.verify(chain).valid, false);
});

test("10. rejects a changed previous hash", () => {
  const chain = structuredClone(makeChain());
  chain.entries[1].previousHash = "0".repeat(64);
  assert.equal(verifier.verify(chain).valid, false);
});

test("11. rejects a changed entry hash", () => {
  const chain = structuredClone(makeChain());
  chain.entries[0].hash = "0".repeat(64);
  assert.equal(verifier.verify(chain).valid, false);
});

test("12. rejects a changed head hash", () => {
  const chain = structuredClone(makeChain());
  chain.headHash = "0".repeat(64);
  assert.equal(verifier.verify(chain).valid, false);
});

test("13. rejects a changed event count", () => {
  const chain = structuredClone(makeChain());
  chain.eventCount = 100;
  assert.equal(verifier.verify(chain).valid, false);
});
