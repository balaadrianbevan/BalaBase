
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION INTEGRATION TESTS
 * Version: 1.1.1
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * TEST COVERAGE:
 * - Coordinator validation.
 * - Execution callback validation.
 * - Durable outcome persistence.
 * - Fencing ownership.
 * - Successful execution.
 * - Failed execution recording.
 * - Active claim preservation.
 * - Completion receipt verification.
 * - Coordinator release failure handling.
 */

import assert from "node:assert/strict";

import {
  DatabaseShardMigrationExecutionCoordinator
} from "./database-shard-migration-execution-coordinator.js";

import {
  DatabaseShardMigrationExecutionIntegration,
  DatabaseShardMigrationExecutionIntegrationError
} from "./database-shard-migration-execution-integration.js";

function createCoordinator() {
  return new DatabaseShardMigrationExecutionCoordinator();
}

function createIntegration({
  coordinator = createCoordinator(),
  execute = async () => ({ copied: true }),
  persistOutcome = async () => true
} = {}) {
  return {
    coordinator,
    integration: new DatabaseShardMigrationExecutionIntegration({
      coordinator,
      execute,
      persistOutcome
    })
  };
}

let passed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

await test("requires a coordinator", () => {
  assert.throws(
    () => new DatabaseShardMigrationExecutionIntegration({
      execute: async () => ({}),
      persistOutcome: async () => true
    }),
    error =>
      error instanceof
        DatabaseShardMigrationExecutionIntegrationError &&
      error.code === "INVALID_COORDINATOR"
  );
});

await test("requires an execution callback", () => {
  const coordinator = createCoordinator();

  assert.throws(
    () => new DatabaseShardMigrationExecutionIntegration({
      coordinator,
      persistOutcome: async () => true
    }),
    error => error.code === "INVALID_EXECUTOR"
  );

  coordinator.close();
});

await test("requires durable outcome persistence", () => {
  const coordinator = createCoordinator();

  assert.throws(
    () => new DatabaseShardMigrationExecutionIntegration({
      coordinator,
      execute: async () => ({})
    }),
    error => error.code === "INVALID_OUTCOME_PERSISTENCE"
  );

  coordinator.close();
});

await test("acquires ownership and executes successfully", async () => {
  const { coordinator, integration } = createIntegration();

  const result = await integration.execute({
    planId: "plan-1",
    ownerId: "server-1"
  });

  assert.equal(result.outcomePersisted, true);
  assert.equal(result.claimReleased, true);
  assert.equal(result.completionReceiptVerified, true);
  assert.equal(result.result.copied, true);
  assert.equal(coordinator.getClaim("plan-1"), null);

  const receipt = coordinator.getCompletion(
    "plan-1",
    result.fencingToken
  );

  assert.ok(receipt);
  assert.equal(receipt.outcomeStatus, "EXECUTION_RETURNED");

  coordinator.close();
});

await test("provides a fencing ownership callback", async () => {
  const { coordinator, integration } = createIntegration({
    execute: async input => {
      assert.equal(input.planId, "plan-1");
      assert.equal(input.ownerId, "server-1");
      assert.equal(input.fencingToken, 1);
      assert.equal(input.assertOwnership(), true);

      return { checked: true };
    }
  });

  const result = await integration.execute({
    planId: "plan-1",
    ownerId: "server-1"
  });

  assert.equal(result.result.checked, true);

  coordinator.close();
});

await test("persists the successful outcome before release", async () => {
  const coordinator = createCoordinator();
  const order = [];

  const integration =
    new DatabaseShardMigrationExecutionIntegration({
      coordinator,

      execute: async () => {
        order.push("execute");
        return { completed: true };
      },

      persistOutcome: async outcome => {
        order.push("persist");

        assert.equal(
          outcome.status,
          "EXECUTION_RETURNED"
        );

        assert.ok(coordinator.getClaim("plan-1"));
      }
    });

  const result = await integration.execute({
    planId: "plan-1",
    ownerId: "server-1"
  });

  order.push("finished");

  assert.deepEqual(order, [
    "execute",
    "persist",
    "finished"
  ]);

  assert.equal(result.claimReleased, true);
  assert.equal(coordinator.getClaim("plan-1"), null);

  coordinator.close();
});

await test("retains claim if outcome persistence fails", async () => {
  const { coordinator, integration } = createIntegration({
    persistOutcome: async () => {
      throw new Error("History database unavailable");
    }
  });

  await assert.rejects(
    integration.execute({
      planId: "plan-1",
      ownerId: "server-1"
    }),
    error =>
      error.code === "OUTCOME_PERSISTENCE_FAILED"
  );

  const claim = coordinator.getClaim("plan-1");

  assert.ok(claim);
  assert.equal(claim.ownerId, "server-1");

  coordinator.close();
});

await test("persists failed execution outcome before release", async () => {
  const coordinator = createCoordinator();
  let persistedOutcome;

  const integration =
    new DatabaseShardMigrationExecutionIntegration({
      coordinator,

      execute: async () => {
        throw new Error("Simulated execution failure");
      },

      persistOutcome: async outcome => {
        persistedOutcome = outcome;
      }
    });

  await assert.rejects(
    integration.execute({
      planId: "plan-1",
      ownerId: "server-1"
    }),
    /Simulated execution failure/
  );

  assert.equal(
    persistedOutcome.status,
    "FAILED_OR_UNCERTAIN"
  );

  assert.equal(
    coordinator.getClaim("plan-1"),
    null
  );

  const completions = coordinator.listCompletions();

  assert.ok(
    completions.some(
      completion =>
        completion.planId === "plan-1" &&
        completion.outcomeStatus === "FAILED_OR_UNCERTAIN"
    )
  );

  coordinator.close();
});

await test("rejects a second execution while a claim is active", async () => {
  const coordinator = createCoordinator();

  coordinator.acquire({
    planId: "plan-1",
    ownerId: "server-1"
  });

  const integration =
    new DatabaseShardMigrationExecutionIntegration({
      coordinator,
      execute: async () => ({ unexpected: true }),
      persistOutcome: async () => true
    });

  await assert.rejects(
    integration.execute({
      planId: "plan-1",
      ownerId: "server-2"
    }),
    error => error.code === "EXECUTION_ALREADY_CLAIMED"
  );

  coordinator.close();
});

await test("rejects invalid execution identities", async () => {
  const { coordinator, integration } = createIntegration();

  await assert.rejects(
    integration.execute({
      planId: "",
      ownerId: "server-1"
    }),
    error => error.code === "INVALID_EXECUTION_IDENTITY"
  );

  coordinator.close();
});

await test(
  "retains claim when coordinator completion receipt cannot be committed",
  async () => {
    const { coordinator, integration } = createIntegration();

    const originalRelease = coordinator.release.bind(coordinator);

    let externallyPersisted = false;

    coordinator.release = () => {
      throw new Error("Simulated coordinator storage failure");
    };

    const failingIntegration =
      new DatabaseShardMigrationExecutionIntegration({
        coordinator,

        execute: async () => ({
          copied: true
        }),

        persistOutcome: async outcome => {
          assert.equal(
            outcome.status,
            "EXECUTION_RETURNED"
          );

          externallyPersisted = true;
        }
      });

    await assert.rejects(
      failingIntegration.execute({
        planId: "plan-release-failure",
        ownerId: "server-1"
      }),
      error =>
        error instanceof
          DatabaseShardMigrationExecutionIntegrationError &&
        error.code === "CLAIM_RELEASE_FAILED"
    );

    assert.equal(externallyPersisted, true);

    const claim = coordinator.getClaim(
      "plan-release-failure"
    );

    assert.ok(claim);
    assert.equal(claim.ownerId, "server-1");
    assert.equal(claim.state, "ACTIVE");

    coordinator.release = originalRelease;

    coordinator.close();
  }
);

console.log(
  `\n${passed} execution integration tests passed.`
);
