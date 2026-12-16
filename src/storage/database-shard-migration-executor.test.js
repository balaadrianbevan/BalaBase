
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTOR TESTS
 * Module: Transactional Shard Data Transfer
 * Version: 1.0.0
 * Created: 16 December 2026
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
  DatabaseShardMigrationExecutor,
  DatabaseShardMigrationExecutorError
} from "./database-shard-migration-executor.js";

function createFixture() {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-executor-")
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

  const userId = "executor-test-user";
  const projectId = "executor-test-project";

  const route = adapter.getShardForProject(
    userId,
    projectId
  );

  const sourceShardId = route.shardId;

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
      "collection-1",
      userId,
      projectId,
      "customers",
      "Test collection",
      "{}",
      1,
      "1.0.0",
      "2026-12-16T00:00:00.000Z",
      "2026-12-16T00:00:00.000Z"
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
      "record-1",
      "collection-1",
      userId,
      projectId,
      '{"name":"Test Customer"}',
      "2026-12-16T00:00:00.000Z",
      "2026-12-16T00:00:00.000Z"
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

test("requires a migration manager", () => {
  assert.throws(
    () => new DatabaseShardMigrationExecutor(),
    {
      code: "MIGRATION_MANAGER_REQUIRED"
    }
  );
});

test("copies and verifies collections and records", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.createPlan();

    const result = await fixture.executor.executeMigration(
      plan.planId
    );

    assert.equal(result.status, "COPIED_AND_VERIFIED");
    assert.equal(result.collectionCount, 1);
    assert.equal(result.recordCount, 1);
    assert.equal(result.sourcePreserved, true);
    assert.equal(result.routingChanged, false);
    assert.ok(result.checksum);
  } finally {
    fixture.cleanup();
  }
});

test("preserves source collections and records", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.createPlan();

    await fixture.executor.executeMigration(plan.planId);

    const source = fixture.getDatabase(
      fixture.sourceShardId
    );

    const collection = source.prepare(`
      SELECT id
      FROM database_collections
      WHERE id = ?
    `).get("collection-1");

    const record = source.prepare(`
      SELECT id
      FROM database_records
      WHERE id = ?
    `).get("record-1");

    assert.ok(collection);
    assert.ok(record);
  } finally {
    fixture.cleanup();
  }
});

test("prevents duplicate execution of the same plan", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.createPlan();

    await fixture.executor.executeMigration(plan.planId);

    await assert.rejects(
      fixture.executor.executeMigration(plan.planId),
      {
        code: "MIGRATION_ALREADY_EXECUTED"
      }
    );
  } finally {
    fixture.cleanup();
  }
});

test("rejects a plan when source data changes", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.createPlan();

    const source = fixture.getDatabase(
      fixture.sourceShardId
    );

    source.prepare(`
      UPDATE database_records
      SET data_json = ?
      WHERE id = ?
    `).run(
      '{"name":"Changed Customer"}',
      "record-1"
    );

    await assert.rejects(
      fixture.executor.executeMigration(plan.planId),
      {
        code: "SOURCE_DATA_CHANGED"
      }
    );

    const destination = fixture.getDatabase(
      fixture.destinationShardId
    );

    const copied = destination.prepare(`
      SELECT id
      FROM database_records
      WHERE id = ?
    `).get("record-1");

    assert.equal(copied, undefined);
  } finally {
    fixture.cleanup();
  }
});

test("rejects destination conflicts before copying", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const destination = fixture.getDatabase(
      fixture.destinationShardId
    );

    destination.prepare(`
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
      "existing-collection",
      fixture.userId,
      fixture.projectId,
      "customers",
      "Existing collection",
      "{}",
      1,
      "1.0.0",
      "2026-12-16T00:00:00.000Z",
      "2026-12-16T00:00:00.000Z"
    );

    const plan = await fixture.createPlan();

    await assert.rejects(
      fixture.executor.executeMigration(plan.planId),
      {
        code: "PLAN_NOT_READY"
      }
    );
  } finally {
    fixture.cleanup();
  }
});

test("rolls back destination writes when copying fails", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const destination = fixture.getDatabase(
      fixture.destinationShardId
    );

    destination.exec(`
      CREATE TRIGGER reject_record_insert
      BEFORE INSERT ON database_records
      BEGIN
        SELECT RAISE(ABORT, 'Forced migration test failure');
      END;
    `);

    const plan = await fixture.createPlan();

    await assert.rejects(
      fixture.executor.executeMigration(plan.planId),
      DatabaseShardMigrationExecutorError
    );

    const destinationCollectionCount = destination.prepare(`
      SELECT COUNT(*) AS count
      FROM database_collections
      WHERE user_id = ?
        AND project_id = ?
    `).get(
      fixture.userId,
      fixture.projectId
    ).count;

    assert.equal(destinationCollectionCount, 0);

    const status = fixture.executor.getExecutionStatus(
      plan.planId
    );

    assert.equal(status.status, "FAILED");
    assert.equal(status.destinationCommitted, false);
  } finally {
    fixture.cleanup();
  }
});

test("does not change project shard routing", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const before = fixture.adapter.getShardForProject(
      fixture.userId,
      fixture.projectId
    ).shardId;

    const plan = await fixture.createPlan();

    await fixture.executor.executeMigration(plan.planId);

    const after = fixture.adapter.getShardForProject(
      fixture.userId,
      fixture.projectId
    ).shardId;

    assert.equal(before, after);
    assert.equal(after, fixture.sourceShardId);
  } finally {
    fixture.cleanup();
  }
});

test("reports execution status and safe operating mode", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.createPlan();

    await fixture.executor.executeMigration(plan.planId);

    const execution = fixture.executor.getExecutionStatus(
      plan.planId
    );

    assert.equal(
      execution.status,
      "COPIED_AND_VERIFIED"
    );

    const status = fixture.executor.getStatus();

    assert.equal(
      status.mode,
      "CONTROLLED_EXECUTION"
    );

    assert.equal(
      status.automaticRoutingEnabled,
      false
    );

    assert.equal(
      status.sourceDeletionEnabled,
      false
    );

    assert.equal(status.executionCount, 1);

    assert.equal(
      fixture.executor.listExecutions().length,
      1
    );
  } finally {
    fixture.cleanup();
  }
});

test("rejects operations after executor is closed", () => {
  const fixture = createFixture();

  try {
    fixture.executor.close();

    assert.throws(
      () => fixture.executor.getStatus(),
      {
        code: "EXECUTOR_CLOSED"
      }
    );
  } finally {
    fixture.adapter.close();

    rmSync(path.dirname(
      fixture.getDatabase(fixture.sourceShardId).name
    ), {
      recursive: true,
      force: true
    });
  }
});
