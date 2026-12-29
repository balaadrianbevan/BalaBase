
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION COORDINATOR TESTS
 * Version: 1.1.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseShardMigrationExecutionCoordinator,
  DatabaseShardMigrationExecutionCoordinatorError
} from "./database-shard-migration-execution-coordinator.js";

function createCoordinator() {
  return new DatabaseShardMigrationExecutionCoordinator();
}

function expectCode(callback, code) {
  assert.throws(callback, error =>
    error instanceof
      DatabaseShardMigrationExecutionCoordinatorError &&
    error.code === code
  );
}

function complete(coordinator, claim, status = "SUCCEEDED") {
  return coordinator.release({
    ...claim,
    outcome: {
      status,
      details: { verified: true }
    }
  });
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

  assert.equal(claim.fencingToken, 1);
  assert.equal(claim.state, "ACTIVE");

  coordinator.close();
});

test("prevents a second owner acquiring the same plan", () => {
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

  assert.equal(coordinator.assertOwnership(claim), true);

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

test("does not release without a structured outcome", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.release(claim),
    "INVALID_COMPLETION_OUTCOME"
  );

  assert.ok(coordinator.getClaim("plan-1"));
  assert.equal(coordinator.getCompletion("plan-1", 1), null);

  coordinator.close();
});

test("rejects an invalid completion outcome", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.release({
      ...claim,
      outcome: { status: "" }
    }),
    "INVALID_COMPLETION_OUTCOME"
  );

  assert.ok(coordinator.getClaim("plan-1"));

  coordinator.close();
});

test("records completion and releases claim", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  const result = complete(coordinator, claim);

  assert.equal(result.released, true);
  assert.equal(result.outcomeStatus, "SUCCEEDED");
  assert.equal(coordinator.getClaim("plan-1"), null);

  const receipt = coordinator.getCompletion("plan-1", 1);

  assert.ok(receipt);
  assert.equal(receipt.outcome.status, "SUCCEEDED");
  assert.equal(receipt.ownerId, "server-1");

  coordinator.close();
});

test("rejects release by a different owner", () => {
  const coordinator = createCoordinator();

  const claim = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  expectCode(
    () => coordinator.release({
      ...claim,
      ownerId: "server-2",
      outcome: { status: "SUCCEEDED" }
    }),
    "EXECUTION_OWNERSHIP_LOST"
  );

  assert.ok(coordinator.getClaim("plan-1"));

  coordinator.close();
});

test("increments fencing tokens after safe completion", () => {
  const coordinator = createCoordinator();

  const first = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  complete(coordinator, first);

  const second = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-2"
  });

  assert.equal(second.fencingToken, 2);

  coordinator.close();
});

test("retains active claims across coordinator restarts", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-execution-")
  );

  const databasePath = join(directory, "execution.sqlite");

  try {
    const first = new DatabaseShardMigrationExecutionCoordinator({
      databasePath
    });

    first.acquire({
      planId: "plan-persistent",
      ownerId: "server-1"
    });

    first.close();

    const second = new DatabaseShardMigrationExecutionCoordinator({
      databasePath
    });

    try {
      const claim = second.getClaim("plan-persistent");

      assert.ok(claim);
      assert.equal(claim.ownerId, "server-1");
      assert.equal(claim.fencingToken, 1);

      expectCode(
        () => second.acquire({
          planId: "plan-persistent",
          ownerId: "server-2"
        }),
        "EXECUTION_ALREADY_CLAIMED"
      );
    } finally {
      second.close();
    }
  } finally {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  }
});

test("completion receipts survive coordinator restarts", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-receipt-")
  );

  const databasePath = join(directory, "execution.sqlite");

  try {
    const first = new DatabaseShardMigrationExecutionCoordinator({
      databasePath
    });

    const claim = first.acquire({
      planId: "plan-persistent",
      ownerId: "server-1"
    });

    complete(first, claim, "UNCERTAIN");
    first.close();

    const second = new DatabaseShardMigrationExecutionCoordinator({
      databasePath
    });

    try {
      const receipt = second.getCompletion("plan-persistent", 1);

      assert.ok(receipt);
      assert.equal(receipt.outcomeStatus, "UNCERTAIN");
      assert.equal(receipt.outcome.status, "UNCERTAIN");
      assert.equal(second.getClaim("plan-persistent"), null);
    } finally {
      second.close();
    }
  } finally {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  }
});

test("lists claims and completion receipts", () => {
  const coordinator = createCoordinator();

  const first = coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  coordinator.acquire({
    planId: "plan-2",
    ownerId: "server-2"
  });

  complete(coordinator, first);

  assert.equal(coordinator.listClaims().length, 1);
  assert.equal(coordinator.listCompletions().length, 1);

  coordinator.close();
});



test("watermarks execution claim and completion transactions across restart", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-execution-watermark-"));
  const databasePath = join(directory, "execution.sqlite");
  let coordinator = new DatabaseShardMigrationExecutionCoordinator({ databasePath });
  try {
    assert.equal(coordinator.watermark.read().sequence, 0);
    const claim = coordinator.acquire({ planId: "watermark-plan", ownerId: "server-1" });
    assert.equal(coordinator.watermark.read().sequence, 1);
    coordinator.release({ ...claim, outcome: { status: "SUCCEEDED", details: { watermark: true } } });
    assert.equal(coordinator.watermark.read().sequence, 2);
    coordinator.close();
    coordinator = new DatabaseShardMigrationExecutionCoordinator({ databasePath });
    assert.equal(coordinator.watermark.read().sequence, 2);
  } finally {
    coordinator.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

console.log(`\n${passed} execution coordinator tests passed.`);
