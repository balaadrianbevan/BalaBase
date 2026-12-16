
/*
 * BALABASE DATABASE SHARDED STORAGE ADAPTER TESTS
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

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseShardedStorageAdapter,
  DatabaseShardedStorageAdapterError
} from "./database-sharded-storage-adapter.js";

function createFixture() {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-shards-")
  );

  const storage = new DatabaseShardedStorageAdapter({
    shards: [
      {
        id: "shard-a",
        databasePath: join(directory, "shard-a.sqlite"),
        weight: 1
      },
      {
        id: "shard-b",
        databasePath: join(directory, "shard-b.sqlite"),
        weight: 1
      }
    ]
  });

  return {
    directory,
    storage,
    cleanup() {
      storage.close();

      rmSync(directory, {
        recursive: true,
        force: true
      });
    }
  };
}

test("requires at least one database shard", () => {
  assert.throws(
    () => new DatabaseShardedStorageAdapter({
      shards: []
    }),
    error => error.code === "SHARDS_REQUIRED"
  );
});

test("requires a database path for every shard", () => {
  assert.throws(
    () => new DatabaseShardedStorageAdapter({
      shards: [
        { id: "shard-a" }
      ]
    }),
    error => error.code === "DATABASE_PATH_REQUIRED"
  );
});

test("rejects duplicate database paths", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-duplicate-")
  );

  const databasePath = join(
    directory,
    "shared.sqlite"
  );

  try {
    assert.throws(
      () => new DatabaseShardedStorageAdapter({
        shards: [
          {
            id: "shard-a",
            databasePath
          },
          {
            id: "shard-b",
            databasePath
          }
        ]
      }),
      error => error.code === "DUPLICATE_DATABASE_PATH"
    );
  } finally {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  }
});

test("creates independent shard database adapters", () => {
  const fixture = createFixture();

  try {
    assert.equal(
      fixture.storage.getShardStatus().totalShards,
      2
    );
  } finally {
    fixture.cleanup();
  }
});

test("routes the same project consistently", () => {
  const fixture = createFixture();

  try {
    const first = fixture.storage.getShardForProject(
      "user-1",
      "project-1"
    );

    const second = fixture.storage.getShardForProject(
      "user-1",
      "project-1"
    );

    assert.equal(first.shardId, second.shardId);
  } finally {
    fixture.cleanup();
  }
});

test("creates and retrieves a collection", async () => {
  const fixture = createFixture();

  try {
    const collection = await fixture.storage.createCollection(
      "user-1",
      "project-1",
      {
        name: "customers",
        description: "Customer records",
        fields: []
      }
    );

    const retrieved = await fixture.storage.getCollection(
      "user-1",
      "project-1",
      collection.id
    );

    assert.equal(retrieved.name, "customers");
    assert.equal(retrieved.id, collection.id);
  } finally {
    fixture.cleanup();
  }
});

test("creates and retrieves a record", async () => {
  const fixture = createFixture();

  try {
    const collection = await fixture.storage.createCollection(
      "user-1",
      "project-1",
      {
        name: "products",
        fields: []
      }
    );

    const record = await fixture.storage.createRecord(
      "user-1",
      "project-1",
      collection.id,
      {
        name: "Product A",
        price: 500
      }
    );

    const retrieved = await fixture.storage.getRecord(
      "user-1",
      "project-1",
      collection.id,
      record.id
    );

    assert.equal(retrieved.name, "Product A");
    assert.equal(retrieved.price, 500);
  } finally {
    fixture.cleanup();
  }
});

test("keeps collection access scoped to its user and project", async () => {
  const fixture = createFixture();

  try {
    const collection = await fixture.storage.createCollection(
      "user-1",
      "project-1",
      {
        name: "private-data",
        fields: []
      }
    );

    const otherUserResult = await fixture.storage.getCollection(
      "user-2",
      "project-1",
      collection.id
    );

    const otherProjectResult = await fixture.storage.getCollection(
      "user-1",
      "project-2",
      collection.id
    );

    assert.equal(otherUserResult, null);
    assert.equal(otherProjectResult, null);
  } finally {
    fixture.cleanup();
  }
});

test("checks the health of active shards", async () => {
  const fixture = createFixture();

  try {
    const result = await fixture.storage.checkConnection();

    assert.equal(result.connected, true);
    assert.equal(result.totalShards, 2);
    assert.equal(result.healthyShards, 2);
  } finally {
    fixture.cleanup();
  }
});

test("does not route projects to disabled shards", () => {
  const fixture = createFixture();

  try {
    fixture.storage.setShardEnabled(
      "shard-a",
      false
    );

    const result = fixture.storage.getShardForProject(
      "user-1",
      "project-1"
    );

    assert.equal(result.shardId, "shard-b");
  } finally {
    fixture.cleanup();
  }
});

test("updates shard weights", () => {
  const fixture = createFixture();

  try {
    const result = fixture.storage.updateShardWeight(
      "shard-a",
      5
    );

    assert.equal(result.weight, 5);
  } finally {
    fixture.cleanup();
  }
});

test("closes all database connections", () => {
  const fixture = createFixture();

  const result = fixture.storage.close();

  assert.equal(result.success, true);
  assert.equal(result.closedShards, 2);

  assert.throws(
    () => fixture.storage.getShardForProject(
      "user-1",
      "project-1"
    ),
    error => error.code === "ADAPTER_CLOSED"
  );

  rmSync(fixture.directory, {
    recursive: true,
    force: true
  });
});

test("closing the adapter twice is safe", () => {
  const fixture = createFixture();

  try {
    fixture.storage.close();

    const result = fixture.storage.close();

    assert.equal(result.success, true);
    assert.equal(result.alreadyClosed, true);
  } finally {
    rmSync(fixture.directory, {
      recursive: true,
      force: true
    });
  }
});
