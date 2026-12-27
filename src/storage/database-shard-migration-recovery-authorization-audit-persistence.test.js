
/*
 * BALABASE RECOVERY AUDIT PERSISTENCE TESTS
 * Version: 1.4.0
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChain
} from "./database-shard-migration-recovery-authorization-audit-chain.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier
} from "./database-shard-migration-recovery-authorization-audit-chain-verifier.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditChainStore
} from "./database-shard-migration-recovery-authorization-audit-chain-store.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditCheckpointStore
} from "./database-shard-migration-recovery-authorization-audit-checkpoint-store.js";

import {
  DatabaseShardMigrationRecoveryAuthorizationAuditPersistence
} from "./database-shard-migration-recovery-authorization-audit-persistence.js";

const builder = new DatabaseShardMigrationRecoveryAuthorizationAuditChain();
const verifier = new DatabaseShardMigrationRecoveryAuthorizationAuditChainVerifier();

function makeEvents() {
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

function setup(t) {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-audit-persistence-")
  );

  const chainStore =
    new DatabaseShardMigrationRecoveryAuthorizationAuditChainStore({
      databasePath: path.join(directory, "chains.sqlite")
    });

  const checkpointStore =
    new DatabaseShardMigrationRecoveryAuthorizationAuditCheckpointStore({
      databasePath: path.join(directory, "checkpoints.sqlite")
    });

  t.after(() => {
    chainStore.close();
    checkpointStore.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return { directory, chainStore, checkpointStore };
}

test("1. creates a valid persistent audit snapshot", t => {
  const { chainStore } = setup(t);
  const result = chainStore.saveSnapshot(
    builder.create(makeEvents())
  );

  assert.equal(result.saved, true);
  assert.equal(result.revision, 1);
  assert.equal(result.eventCount, 3);
});

test("2. retrieves the saved snapshot", t => {
  const { chainStore } = setup(t);
  const chain = builder.create(makeEvents());

  chainStore.saveSnapshot(chain);

  const saved = chainStore.getLatest("request-1");

  assert.equal(saved.requestId, "request-1");
  assert.equal(saved.eventCount, 3);
  assert.equal(verifier.verify(saved.chain).valid, true);
});

test("3. repeated identical snapshots are idempotent", t => {
  const { chainStore } = setup(t);
  const chain = builder.create(makeEvents());

  chainStore.saveSnapshot(chain);
  const second = chainStore.saveSnapshot(chain);

  assert.equal(second.alreadyExists, true);
  assert.equal(second.revision, 1);
});

test("4. rejects a rewritten audit history", t => {
  const { chainStore } = setup(t);
  const original = builder.create(makeEvents());

  chainStore.saveSnapshot(original);

  const changedEvents = makeEvents();
  changedEvents[0].actorId = "different-actor";

  const changed = builder.create(changedEvents);

  assert.throws(
    () => chainStore.saveSnapshot(changed),
    error => error.code === "CHAIN_REWRITE_REJECTED" ||
      error.code === "CHAIN_HISTORY_MISMATCH"
  );
});

test("5. lists snapshot revisions in order", t => {
  const { chainStore } = setup(t);
  const firstEvents = makeEvents();

  chainStore.saveSnapshot(builder.create(firstEvents));

  const secondEvents = [
    ...firstEvents,
    {
      eventId: "event-4",
      requestId: "request-1",
      actorId: "reviewer-1",
      eventType: "EXPIRED",
      createdAt: "2026-12-17T10:03:00.000Z"
    }
  ];

  chainStore.saveSnapshot(builder.create(secondEvents));

  const snapshots = chainStore.listSnapshots("request-1");

  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0].revision, 1);
  assert.equal(snapshots[1].revision, 2);
});

test("6. records and verifies a checkpoint", t => {
  const { checkpointStore } = setup(t);
  const chain = builder.create(makeEvents());

  const checkpoint = checkpointStore.recordCheckpoint({
    requestId: chain.requestId,
    revision: 1,
    eventCount: chain.eventCount,
    headHash: chain.headHash,
    snapshotHash: "a".repeat(64)
  });

  assert.equal(typeof checkpoint.checkpointHash, "string");
  assert.equal(checkpointStore.verify("request-1").valid, true);
});

test("7. repeated checkpoint recording is idempotent", t => {
  const { checkpointStore } = setup(t);

  const input = {
    requestId: "request-1",
    revision: 1,
    eventCount: 3,
    headHash: "b".repeat(64),
    snapshotHash: "a".repeat(64)
  };

  checkpointStore.recordCheckpoint(input);

  const second = checkpointStore.recordCheckpoint(input);

  assert.equal(second.alreadyExists, true);
});

test("8. rejects checkpoint revision gaps", t => {
  const { checkpointStore } = setup(t);

  assert.throws(
    () => checkpointStore.recordCheckpoint({
      requestId: "request-1",
      revision: 2,
      eventCount: 3,
      headHash: "b".repeat(64),
      snapshotHash: "a".repeat(64)
    }),
    error => error.code === "INITIAL_REVISION_INVALID"
  );
});

test("9. captures and verifies an authorized audit trail", t => {
  const { chainStore, checkpointStore } = setup(t);

  const authorizationStore = {
    getRequest() {
      return {
        requestId: "request-1",
        requesterId: "owner-1",
        approverId: "reviewer-1"
      };
    },
    listEvents() {
      return makeEvents();
    }
  };

  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditPersistence({
      authorizationStore,
      chainStore,
      checkpointStore,
      authorizeRead: () => true
    });

  const input = {
    requestId: "request-1",
    userId: "owner-1",
    projectId: "project-1",
    actorId: "owner-1"
  };

  const captured = service.capture(input);
  const result = service.verify(input);

  assert.equal(captured.saved, true);
  assert.equal(result.valid, true);
  assert.equal(result.reason, "AUDIT_PERSISTENCE_VERIFIED");
  assert.equal(result.readOnly, true);
});

test("10. denies unauthorized audit capture", t => {
  const { chainStore, checkpointStore } = setup(t);

  const authorizationStore = {
    getRequest() {
      return {
        requestId: "request-1",
        requesterId: "owner-1",
        approverId: "reviewer-1"
      };
    },
    listEvents() {
      return makeEvents();
    }
  };

  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditPersistence({
      authorizationStore,
      chainStore,
      checkpointStore,
      authorizeRead: () => false
    });

  assert.throws(
    () => service.capture({
      requestId: "request-1",
      userId: "owner-1",
      projectId: "project-1",
      actorId: "unauthorized-user"
    }),
    error => error.code === "AUDIT_READ_DENIED"
  );
});

test("11. verification never authorizes recovery operations", t => {
  const { chainStore, checkpointStore } = setup(t);

  const authorizationStore = {
    getRequest() {
      return {
        requestId: "request-1",
        requesterId: "owner-1",
        approverId: "reviewer-1"
      };
    },
    listEvents() {
      return makeEvents();
    }
  };

  const service =
    new DatabaseShardMigrationRecoveryAuthorizationAuditPersistence({
      authorizationStore,
      chainStore,
      checkpointStore,
      authorizeRead: () => true
    });

  const input = {
    requestId: "request-1",
    userId: "owner-1",
    projectId: "project-1",
    actorId: "owner-1"
  };

  service.capture(input);
  const result = service.verify(input);

  assert.equal(result.valid, true);
  assert.equal(result.migrationExecutionAuthorized, false);
  assert.equal(result.sourceDeletionAuthorized, false);
  assert.equal(result.routingChangeAuthorized, false);
});
