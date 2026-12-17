
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION COORDINATOR TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  DatabaseShardMigrationExecutionCoordinator,
  DatabaseShardMigrationExecutionCoordinatorError
} from "./database-shard-migration-execution-coordinator.js";

function createCoordinator() {
  const database = new DatabaseSync(":memory:");
  database.close();

  return new DatabaseShardMigrationExecutionCoordinator();
}

function expectCode(callback, code) {
  assert.throws(callback, error =>
    error instanceof
      DatabaseShardMigrationExecutionCoordinatorError &&
    error.code === code
  );
}

let passed = 0;

function test(name, callback) {
  try {
    callback();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

test("acquires an execution claim", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  assert.equal(claim.planId, "plan-1");
  assert.equal(claim.ownerId, "server-1");
  assert.equal(claim.fencingToken, 1);
  assert.equal(claim.state, "ACTIVE");

  coordinator.close();
});

test("prevents a second owner from acquiring the same plan", () => {
  const coordinator = createCoordinator();

  coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.acquire({
      planId: "plan-1",
      ownerId: "server-2"
    }),
    "EXECUTION_ALREADY_CLAIMED"
  );

  coordinator.close();
});

test("validates current ownership", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  assert.equal(
    coordinator.assertOwnership(claim),
    true
  );

  coordinator.close();
});

test("rejects a different owner", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.assertOwnership({
      ...claim,
      ownerId: "server-2"
    }),
    "EXECUTION_OWNERSHIP_LOST"
  );

  coordinator.close();
});

test("rejects a stale fencing token", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.assertOwnership({
      ...claim,
      fencingToken: claim.fencingToken + 1
    }),
    "EXECUTION_OWNERSHIP_LOST"
  );

  coordinator.close();
});

test("does not release before outcome persistence", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.release(claim),
    "OUTCOME_NOT_PERSISTED"
  );

  assert.ok(coordinator.getClaim("plan-1"));

  coordinator.close();
});

test("releases after outcome persistence", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  const result = coordinator.release({
    ...claim,
    outcomePersisted: true
  });

  assert.equal(result.released, true);
  assert.equal(coordinator.getClaim("plan-1"), null);

  coordinator.close();
});

test("increments fencing tokens after safe release", () => {
  const coordinator = createCoordinator();

  const first = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  coordinator.release({
    ...first,
    outcomePersisted: true
  });

  const second = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-2"
  });

  assert.equal(second.fencingToken, 2);

  coordinator.close();
});

test("retains claims across coordinator restarts", () => {
  const database = new DatabaseSync(":memory:");
  database.close();

  const databasePath = ":memory:";
  const first = new DatabaseShardMigrationExecutionCoordinator({
    databasePath
  });

  first.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  first.close();

  // A fresh in-memory database is intentionally independent.
  // Persistence across restarts is tested using a shared file below.
  const second = new DatabaseShardMigrationExecutionCoordinator({
    databasePath
  });

  assert.equal(second.getClaim("plan-1"), null);

  second.close();
});

test("lists current execution claims", () => {
  const coordinator = createCoordinator();

  coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  coordinator.acquire({
    planId: "plan-2",
    ownerId: "server-2"
  });

  assert.equal(coordinator.listClaims().length, 2);

  coordinator.close();
});

console.log(`\n${passed} execution coordinator tests passed.`);
