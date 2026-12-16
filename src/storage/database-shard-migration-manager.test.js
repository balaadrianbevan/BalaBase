
/*
 * BALABASE DATABASE SHARD MIGRATION MANAGER TESTS
 * Module: Migration Planning and Validation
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
  DatabaseShardMigrationManager,
  DatabaseShardMigrationError
} from "./database-shard-migration-manager.js";

import {
  DatabaseShardedStorageAdapter
} from "./database-sharded-storage-adapter.js";

function createFixture() {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-migration-")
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

  const userId = "migration-test-user";
  const projectId = "migration-test-project";

  const route = adapter.getShardForProject(
    userId,
    projectId
  );

  const sourceShardId = route.shardId;
  const destinationShardId =
    sourceShardId === "shard-a" ? "shard-b" : "shard-a";

  function seedSource() {
    const database = adapter.adapters.get(
      sourceShardId
    ).database;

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
      "Migration test collection",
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

  function seedDestinationCollection() {
    const database = adapter.adapters.get(
      destinationShardId
    ).database;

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
      "destination-collection",
      userId,
      projectId,
      "customers",
      "Existing destination collection",
      "{}",
      1,
      "1.0.0",
      "2026-12-16T00:00:00.000Z",
      "2026-12-16T00:00:00.000Z"
    );
  }

  function cleanup() {
    try {
      adapter.close();
    } finally {
      rmSync(directory, {
        recursive: true,
        force: true
      });
    }
  }

  return {
    adapter,
    manager,
    userId,
    projectId,
    sourceShardId,
    destinationShardId,
    seedSource,
    seedDestinationCollection,
    cleanup
  };
}

test("requires a valid sharded adapter", () => {
  assert.throws(
    () => new DatabaseShardMigrationManager(),
    DatabaseShardMigrationError
  );
});

test("creates a migration preview", () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = fixture.manager.planMigration({
      userId: fixture.userId,
      projectId: fixture.projectId,
      destinationShardId: fixture.destinationShardId
    });

    return Promise.resolve(plan).then(result => {
      assert.equal(result.status, "PLANNED");
      assert.equal(result.mode, "PREVIEW_ONLY");
      assert.equal(result.collectionCount, 1);
      assert.equal(result.recordCount, 1);
      assert.equal(result.readyForCopy, true);
      assert.ok(result.planId);
      assert.ok(result.sourceChecksum);
    });
  } finally {
    // Cleanup is performed after the asynchronous test below.
  }
});

test("rejects migration to the source shard", async () => {
  const fixture = createFixture();

  try {
    await assert.rejects(
      fixture.manager.planMigration({
        userId: fixture.userId,
        projectId: fixture.projectId,
        destinationShardId: fixture.sourceShardId
      }),
      {
        code: "SAME_SOURCE_AND_DESTINATION"
      }
    );
  } finally {
    fixture.cleanup();
  }
});

test("rejects an unknown destination shard", async () => {
  const fixture = createFixture();

  try {
    await assert.rejects(
      fixture.manager.planMigration({
        userId: fixture.userId,
        projectId: fixture.projectId,
        destinationShardId: "missing-shard"
      }),
      {
        code: "DESTINATION_SHARD_NOT_FOUND"
      }
    );
  } finally {
    fixture.cleanup();
  }
});

test("detects destination collection conflicts", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();
    fixture.seedDestinationCollection();

    const plan = await fixture.manager.planMigration({
      userId: fixture.userId,
      projectId: fixture.projectId,
      destinationShardId: fixture.destinationShardId
    });

    assert.equal(plan.readyForCopy, false);
    assert.ok(plan.destinationConflictCount > 0);

    const validation = await fixture.manager.validatePlan(
      plan.planId
    );

    assert.equal(validation.valid, false);
    assert.equal(validation.code, "DESTINATION_CONFLICT");
  } finally {
    fixture.cleanup();
  }
});

test("detects source data changes after planning", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.manager.planMigration({
      userId: fixture.userId,
      projectId: fixture.projectId,
      destinationShardId: fixture.destinationShardId
    });

    const database = fixture.adapter.adapters.get(
      fixture.sourceShardId
    ).database;

    database.prepare(`
      UPDATE database_records
      SET data_json = ?
      WHERE id = ?
    `).run(
      '{"name":"Updated Customer"}',
      "record-1"
    );

    const validation = await fixture.manager.validatePlan(
      plan.planId
    );

    assert.equal(validation.valid, false);
    assert.equal(validation.code, "SOURCE_DATA_CHANGED");
  } finally {
    fixture.cleanup();
  }
});

test("rejects a disabled destination shard", async () => {
  const fixture = createFixture();

  try {
    fixture.adapter.setShardEnabled(
      fixture.destinationShardId,
      false
    );

    await assert.rejects(
      fixture.manager.planMigration({
        userId: fixture.userId,
        projectId: fixture.projectId,
        destinationShardId: fixture.destinationShardId
      }),
      {
        code: "DESTINATION_SHARD_DISABLED"
      }
    );
  } finally {
    fixture.cleanup();
  }
});

test("supports migration plan retrieval", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.manager.planMigration({
      userId: fixture.userId,
      projectId: fixture.projectId,
      destinationShardId: fixture.destinationShardId
    });

    const retrieved = fixture.manager.getPlan(plan.planId);

    assert.equal(retrieved.planId, plan.planId);
    assert.equal(retrieved.sourceShardId, fixture.sourceShardId);
  } finally {
    fixture.cleanup();
  }
});

test("supports migration plan cancellation", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const plan = await fixture.manager.planMigration({
      userId: fixture.userId,
      projectId: fixture.projectId,
      destinationShardId: fixture.destinationShardId
    });

    const result = fixture.manager.cancelPlan(plan.planId);

    assert.equal(result.success, true);
    assert.equal(result.status, "CANCELLED");

    assert.throws(
      () => fixture.manager.getPlan(plan.planId),
      {
        code: "PLAN_NOT_FOUND"
      }
    );
  } finally {
    fixture.cleanup();
  }
});

test("reports preview-only status", () => {
  const fixture = createFixture();

  try {
    const status = fixture.manager.getStatus();

    assert.equal(status.mode, "PREVIEW_ONLY");
    assert.equal(status.executionEnabled, false);
    assert.equal(status.activePlans, 0);
  } finally {
    fixture.cleanup();
  }
});

test("does not modify source records during planning", async () => {
  const fixture = createFixture();

  try {
    fixture.seedSource();

    const database = fixture.adapter.adapters.get(
      fixture.sourceShardId
    ).database;

    const before = database.prepare(`
      SELECT data_json
      FROM database_records
      WHERE id = ?
    `).get("record-1");

    await fixture.manager.planMigration({
      userId: fixture.userId,
      projectId: fixture.projectId,
      destinationShardId: fixture.destinationShardId
    });

    const after = database.prepare(`
      SELECT data_json
      FROM database_records
      WHERE id = ?
    `).get("record-1");

    assert.deepEqual(after, before);
  } finally {
    fixture.cleanup();
  }
});
