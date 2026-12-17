
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTOR FENCING TESTS
 * Module: Execution Ownership and Transaction Fencing
 * Version: 1.0.1
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import os from "node:os";
import path from "node:path";

import {
  DatabaseShardedStorageAdapter
} from "./database-sharded-storage-adapter.js";

import {
  DatabaseShardMigrationManager
} from "./database-shard-migration-manager.js";

import {
  DatabaseShardMigrationExecutor
} from "./database-shard-migration-executor.js";

function createFixture() {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-fencing-")
  );

  const adapter = new DatabaseShardedStorageAdapter({
    shards: [
      {
        id: "shard-a",
        weight: 1,
        databasePath: path.join(directory, "shard-a.sqlite")
      },
      {
        id: "shard-b",
        weight: 1,
        databasePath: path.join(directory, "shard-b.sqlite")
      }
    ]
  });

  const manager = new DatabaseShardMigrationManager({
    shardedAdapter: adapter
  });

  const executor = new DatabaseShardMigrationExecutor({
    migrationManager: manager
  });

  const userId = "fencing-test-user";
  const projectId = "fencing-test-project";

  const sourceShardId = adapter.getShardForProject(
    userId,
    projectId
  ).shardId;

  const destinationShardId =
    sourceShardId === "shard-a"
      ? "shard-b"
      : "shard-a";

  function getDatabase(shardId) {
    return adapter.adapters.get(shardId).database;
  }

  function seedSource() {
    const database = getDatabase(sourceShardId);

    database.prepare(`
      INSERT INTO database_collections (
        id,
        user_id,
        project_id,
        name,
        description,
        fields_json,
        schema_version,
        database_version,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "fencing-collection-1",
      userId,
      projectId,
      "fencing-customers",
      "Fencing test collection",
      "{}",
      1,
      "1.0.0",
      "2026-12-17T00:00:00.000Z",
      "2026-12-17T00:00:00.000Z"
    );

    database.prepare(`
      INSERT INTO database_records (
        id,
        collection_id,
        user_id,
        project_id,
        data_json,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      "fencing-record-1",
      "fencing-collection-1",
      userId,
      projectId,
      '{"name":"Fencing Test"}',
      "2026-12-17T00:00:00.000Z",
      "2026-12-17T00:00:00.000Z"
    );
  }

  async function createPlan() {
    return manager.planMigration({
      userId,
      projectId,
      destinationShardId
    });
  }

  function cleanup() {
    try {
      executor.close();
    } finally {
      try {
        adapter.close();
      } finally {
        rmSync(directory, {
          recursive: true,
          force: true
        });
      }
    }
  }

  return {
    adapter,
    manager,
    executor,
    userId,
    projectId,
    sourceShardId,
    destinationShardId,
    getDatabase,
    seedSource,
    createPlan,
    cleanup
  };
}

test(
  "requires an execution ownership check",
  async () => {
    const fixture = createFixture();

    try {
      fixture.seedSource();

      const plan = await fixture.createPlan();

      await assert.rejects(
        fixture.executor.executeMigration(plan.planId),
        {
          code: "EXECUTION_FENCE_REQUIRED"
        }
      );

      assert.equal(
        fixture.executor.getExecutionStatus(plan.planId),
        null
      );
    } finally {
      fixture.cleanup();
    }
  }
);

test(
  "rejects execution when ownership is already lost",
  async () => {
    const fixture = createFixture();

    try {
      fixture.seedSource();

      const plan = await fixture.createPlan();

      await assert.rejects(
        fixture.executor.executeMigration(
          plan.planId,
          {
            assertOwnership() {
              return false;
            }
          }
        ),
        {
          code: "EXECUTION_OWNERSHIP_LOST"
        }
      );

      const destination = fixture.getDatabase(
        fixture.destinationShardId
      );

      const copied = destination.prepare(`
        SELECT id
        FROM database_records
        WHERE id = ?
      `).get("fencing-record-1");

      assert.equal(copied, undefined);
    } finally {
      fixture.cleanup();
    }
  }
);

test(
  "rolls back destination writes when ownership is lost immediately before commit",
  async () => {
    const fixture = createFixture();

    try {
      fixture.seedSource();

      const plan = await fixture.createPlan();

      let ownershipChecks = 0;

      const result = await fixture.executor.executeMigration(
        plan.planId,
        {
          assertOwnership() {
            ownershipChecks += 1;

            /*
             * Ownership checks:
             *
             * 1. Before loading the plan.
             * 2. After plan validation.
             * 3. Before source transaction.
             * 4. Before destination transaction.
             * 5. Before collection insertion.
             * 6. Before record insertion.
             * 7. Before destination verification.
             * 8. Immediately before destination commit.
             *
             * Ownership is lost at check 8.
             */
            return ownershipChecks < 8;
          }
        }
      ).catch(error => error);

      assert.equal(
        result.code,
        "EXECUTION_OWNERSHIP_LOST"
      );

      assert.equal(ownershipChecks, 8);

      const destination = fixture.getDatabase(
        fixture.destinationShardId
      );

      const collectionCount = destination.prepare(`
        SELECT COUNT(*) AS count
        FROM database_collections
        WHERE user_id = ?
          AND project_id = ?
      `).get(
        fixture.userId,
        fixture.projectId
      ).count;

      const recordCount = destination.prepare(`
        SELECT COUNT(*) AS count
        FROM database_records
        WHERE user_id = ?
          AND project_id = ?
      `).get(
        fixture.userId,
        fixture.projectId
      ).count;

      assert.equal(collectionCount, 0);
      assert.equal(recordCount, 0);

      const status = fixture.executor.getExecutionStatus(
        plan.planId
      );

      assert.equal(status.status, "FAILED");
      assert.equal(status.destinationCommitted, false);
    } finally {
      fixture.cleanup();
    }
  }
);

test(
  "rejects asynchronous ownership checks",
  async () => {
    const fixture = createFixture();

    try {
      fixture.seedSource();

      const plan = await fixture.createPlan();

      await assert.rejects(
        fixture.executor.executeMigration(
          plan.planId,
          {
            assertOwnership: async () => true
          }
        ),
        {
          code: "ASYNC_EXECUTION_FENCE_NOT_SUPPORTED"
        }
      );
    } finally {
      fixture.cleanup();
    }
  }
);

test(
  "does not report automatic routing or source deletion as enabled",
  () => {
    const fixture = createFixture();

    try {
      const status = fixture.executor.getStatus();

      assert.equal(
        status.executionFencingEnabled,
        true
      );

      assert.equal(
        status.automaticRoutingEnabled,
        false
      );

      assert.equal(
        status.sourceDeletionEnabled,
        false
      );
    } finally {
      fixture.cleanup();
    }
  }
);
