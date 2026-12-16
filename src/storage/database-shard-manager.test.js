
/*
 * BALABASE DATABASE SHARD MANAGER TESTS
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardManager,
  DatabaseShardManagerError
} from "./database-shard-manager.js";

function createManager() {
  return new DatabaseShardManager({
    shards: [
      { id: "shard-a", weight: 1 },
      { id: "shard-b", weight: 1 },
      { id: "shard-c", weight: 2 }
    ]
  });
}

test("registers initial database shards", () => {
  const manager = createManager();

  assert.equal(manager.listShards().length, 3);
});

test("rejects duplicate shard IDs", () => {
  assert.throws(
    () => new DatabaseShardManager({
      shards: [
        { id: "shard-a" },
        { id: "shard-a" }
      ]
    }),
    error => error.code === "DUPLICATE_SHARD"
  );
});

test("rejects invalid shard weights", () => {
  assert.throws(
    () => new DatabaseShardManager({
      shards: [
        { id: "shard-a", weight: 0 }
      ]
    }),
    error =>
      error instanceof DatabaseShardManagerError &&
      error.code === "INVALID_SHARD_WEIGHT"
  );
});

test("adds a new database shard", () => {
  const manager = createManager();

  const shard = manager.addShard({
    id: "shard-d",
    weight: 3
  });

  assert.equal(shard.id, "shard-d");
  assert.equal(manager.listShards().length, 4);
});

test("routes the same project consistently", () => {
  const manager = createManager();

  const first = manager.resolveShard({
    userId: "user-1",
    projectId: "project-1"
  });

  const second = manager.resolveShard({
    userId: "user-1",
    projectId: "project-1"
  });

  assert.equal(first.shardId, second.shardId);
});

test("returns a valid active shard", () => {
  const manager = createManager();

  const result = manager.resolveShard({
    userId: "user-1",
    projectId: "project-2"
  });

  assert.ok(
    manager.getShard(result.shardId).enabled
  );
});

test("does not route to disabled shards", () => {
  const manager = createManager();

  manager.setShardEnabled("shard-a", false);
  manager.setShardEnabled("shard-b", false);

  const result = manager.resolveShard({
    userId: "user-1",
    projectId: "project-3"
  });

  assert.equal(result.shardId, "shard-c");
});

test("cannot disable the last active shard", () => {
  const manager = new DatabaseShardManager({
    shards: [
      { id: "shard-a" }
    ]
  });

  assert.throws(
    () => manager.setShardEnabled(
      "shard-a",
      false
    ),
    error => error.code === "LAST_ACTIVE_SHARD"
  );
});

test("updates shard weight", () => {
  const manager = createManager();

  const updated = manager.updateShardWeight(
    "shard-a",
    5
  );

  assert.equal(updated.weight, 5);
});

test("removes a database shard", () => {
  const manager = createManager();

  const result = manager.removeShard("shard-b");

  assert.equal(result.success, true);
  assert.equal(manager.getShard("shard-b"), null);
});

test("rejects invalid tenant routing information", () => {
  const manager = createManager();

  assert.throws(
    () => manager.resolveShard({
      userId: "",
      projectId: "project-1"
    }),
    error => error.code === "INVALID_TENANT_ID"
  );
});

test("returns shard manager status", () => {
  const manager = createManager();

  const status = manager.getStatus();

  assert.equal(status.totalShards, 3);
  assert.equal(status.activeShards, 3);
  assert.equal(status.ready, true);
});

test("does not expose mutable shard records", () => {
  const manager = createManager();

  const shard = manager.getShard("shard-a");

  assert.equal(Object.isFrozen(shard), true);
});
