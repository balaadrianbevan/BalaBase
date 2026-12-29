
/*
 * BALABASE DATABASE SHARD MIGRATION HISTORY TESTS
 * Module: Persistent Migration History Store Tests
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests persistence, validation, ownership isolation,
 * pagination, updates and database lifecycle.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import os from "node:os";
import path from "node:path";

import {
  DatabaseShardMigrationHistory,
  DatabaseShardMigrationHistoryError
} from "./database-shard-migration-history.js";


function createTestStore() {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-migration-history-")
  );

  const databasePath = path.join(
    directory,
    "migration-history.sqlite"
  );

  const store = new DatabaseShardMigrationHistory({
    databasePath
  });

  return {
    directory,
    databasePath,
    store
  };
}


function validInput(overrides = {}) {
  return {
    planId: "plan-001",
    userId: "user-001",
    projectId: "project-001",
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    status: "PLANNED",
    metadata: {
      purpose: "migration-test"
    },
    ...overrides
  };
}


function assertErrorCode(callback, expectedCode) {
  assert.throws(
    callback,
    error =>
      error instanceof DatabaseShardMigrationHistoryError &&
      error.code === expectedCode
  );
}


function withStore(callback) {
  const fixture = createTestStore();

  try {
    callback(fixture.store, fixture);
  } finally {
    fixture.store.close();

    rmSync(fixture.directory, {
      recursive: true,
      force: true
    });
  }
}


// --------------------------------------------------
// 1. CONSTRUCTION AND INPUT VALIDATION
// --------------------------------------------------

test("rejects an invalid database path", () => {
  assertErrorCode(
    () => new DatabaseShardMigrationHistory({
      databasePath: 123
    }),
    "INVALID_DATABASE_PATH"
  );
});


test("creates a migration history store", () => {
  withStore(store => {
    assert.equal(store.closed, false);
    assert.ok(store.database);
  });
});


test("rejects invalid migration input", () => {
  withStore(store => {
    assertErrorCode(
      () => store.create(null),
      "INVALID_INPUT"
    );
  });
});


test("rejects missing required migration fields", () => {
  withStore(store => {
    assertErrorCode(
      () => store.create({
        userId: "user-001"
      }),
      "INVALID_INPUT"
    );
  });
});


test("rejects invalid migration status", () => {
  withStore(store => {
    assertErrorCode(
      () => store.create(
        validInput({
          status: "UNKNOWN_STATUS"
        })
      ),
      "INVALID_STATUS"
    );
  });
});


test("rejects migration between the same shard", () => {
  withStore(store => {
    assertErrorCode(
      () => store.create(
        validInput({
          destinationShardId: "shard-a"
        })
      ),
      "SAME_SHARD"
    );
  });
});


// --------------------------------------------------
// 2. CREATE AND RETRIEVE
// --------------------------------------------------

test("creates and retrieves migration history", () => {
  withStore(store => {
    const created = store.create(validInput());

    assert.ok(created.id);
    assert.equal(created.planId, "plan-001");
    assert.equal(created.userId, "user-001");
    assert.equal(created.projectId, "project-001");
    assert.equal(created.sourceShardId, "shard-a");
    assert.equal(created.destinationShardId, "shard-b");
    assert.equal(created.status, "PLANNED");
    assert.equal(created.collectionCount, 0);
    assert.equal(created.recordCount, 0);

    assert.deepEqual(created.metadata, {
      purpose: "migration-test"
    });

    const retrieved = store.getByPlanId(
      "plan-001",
      "user-001"
    );

    assert.equal(retrieved.id, created.id);
    assert.equal(retrieved.planId, "plan-001");
  });
});


test("retrieves migration history by record ID", () => {
  withStore(store => {
    const created = store.create(validInput());

    const retrieved = store.getById(
      created.id,
      "user-001"
    );

    assert.equal(retrieved.id, created.id);
    assert.equal(retrieved.planId, "plan-001");
  });
});


test("returns null for a migration that does not exist", () => {
  withStore(store => {
    assert.equal(
      store.getByPlanId(
        "missing-plan",
        "user-001"
      ),
      null
    );
  });
});


// --------------------------------------------------
// 3. USER OWNERSHIP AND ISOLATION
// --------------------------------------------------

test("prevents another user from retrieving migration history", () => {
  withStore(store => {
    store.create(validInput());

    assert.equal(
      store.getByPlanId(
        "plan-001",
        "user-002"
      ),
      null
    );
  });
});


test("prevents another user from retrieving history by ID", () => {
  withStore(store => {
    const created = store.create(validInput());

    assert.equal(
      store.getById(
        created.id,
        "user-002"
      ),
      null
    );
  });
});


test("prevents another user from updating migration history", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-002",
        {
          status: "RUNNING"
        }
      ),
      "HISTORY_NOT_FOUND"
    );

    const original = store.getByPlanId(
      "plan-001",
      "user-001"
    );

    assert.equal(original.status, "PLANNED");
  });
});


// --------------------------------------------------
// 4. UPDATE MIGRATION HISTORY
// --------------------------------------------------

test("updates status, counts and checksum", () => {
  withStore(store => {
    store.create(validInput());

    const updated = store.update(
      "plan-001",
      "user-001",
      {
        status: "COPIED_AND_VERIFIED",
        collectionCount: 5,
        recordCount: 120,
        checksum: "sha256-test-checksum",
        startedAt: "2026-12-16T10:00:00.000Z",
        completedAt: "2026-12-16T10:05:00.000Z"
      }
    );

    assert.equal(
      updated.status,
      "COPIED_AND_VERIFIED"
    );

    assert.equal(updated.collectionCount, 5);
    assert.equal(updated.recordCount, 120);

    assert.equal(
      updated.checksum,
      "sha256-test-checksum"
    );

    assert.equal(
      updated.startedAt,
      "2026-12-16T10:00:00.000Z"
    );

    assert.equal(
      updated.completedAt,
      "2026-12-16T10:05:00.000Z"
    );
  });
});


test("updates migration error information", () => {
  withStore(store => {
    store.create(validInput());

    const updated = store.update(
      "plan-001",
      "user-001",
      {
        status: "FAILED",
        errorCode: "COPY_FAILED",
        errorMessage: "Migration verification failed."
      }
    );

    assert.equal(updated.status, "FAILED");
    assert.equal(updated.errorCode, "COPY_FAILED");

    assert.equal(
      updated.errorMessage,
      "Migration verification failed."
    );
  });
});


test("updates migration metadata", () => {
  withStore(store => {
    store.create(validInput());

    const updated = store.update(
      "plan-001",
      "user-001",
      {
        metadata: {
          verified: true,
          attempt: 2
        }
      }
    );

    assert.deepEqual(updated.metadata, {
      verified: true,
      attempt: 2
    });
  });
});


test("preserves existing fields when updating only status", () => {
  withStore(store => {
    store.create(validInput());

    store.update(
      "plan-001",
      "user-001",
      {
        recordCount: 50,
        checksum: "original-checksum"
      }
    );

    const updated = store.update(
      "plan-001",
      "user-001",
      {
        status: "RUNNING"
      }
    );

    assert.equal(updated.status, "RUNNING");
    assert.equal(updated.recordCount, 50);
    assert.equal(updated.checksum, "original-checksum");
  });
});


// --------------------------------------------------
// 5. REJECT INVALID UPDATES
// --------------------------------------------------

test("rejects invalid update status", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-001",
        {
          status: "INVALID"
        }
      ),
      "INVALID_STATUS"
    );
  });
});


test("rejects negative collection counts", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-001",
        {
          collectionCount: -1
        }
      ),
      "INVALID_INPUT"
    );
  });
});


test("rejects negative record counts", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-001",
        {
          recordCount: -1
        }
      ),
      "INVALID_INPUT"
    );
  });
});


test("rejects invalid checksum", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-001",
        {
          checksum: 123
        }
      ),
      "INVALID_CHECKSUM"
    );
  });
});


test("rejects unsupported update fields", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-001",
        {
          userId: "user-002"
        }
      ),
      "FIELD_NOT_ALLOWED"
    );
  });
});


test("rejects oversized error messages", () => {
  withStore(store => {
    store.create(validInput());

    assertErrorCode(
      () => store.update(
        "plan-001",
        "user-001",
        {
          errorMessage: "x".repeat(2001)
        }
      ),
      "INVALID_INPUT"
    );
  });
});


test("rejects updates for nonexistent migration history", () => {
  withStore(store => {
    assertErrorCode(
      () => store.update(
        "missing-plan",
        "user-001",
        {
          status: "RUNNING"
        }
      ),
      "HISTORY_NOT_FOUND"
    );
  });
});


// --------------------------------------------------
// 6. DUPLICATE MIGRATION IDS
// --------------------------------------------------

test("rejects duplicate migration plan IDs", () => {
  withStore(store => {
    store.create(validInput());

    assert.throws(() => {
      store.create(validInput());
    });
  });
});


// --------------------------------------------------
// 7. PROJECT LISTING AND PAGINATION
// --------------------------------------------------

test("lists migration history belonging to a project", () => {
  withStore(store => {
    store.create(validInput({
      planId: "plan-a"
    }));

    store.create(validInput({
      planId: "plan-b"
    }));

    store.create(validInput({
      planId: "plan-c",
      projectId: "project-002"
    }));

    const results = store.listByProject(
      "user-001",
      "project-001"
    );

    assert.equal(results.length, 2);

    assert.ok(
      results.every(
        item => item.projectId === "project-001"
      )
    );
  });
});


test("isolates project history by user", () => {
  withStore(store => {
    store.create(validInput());

    const results = store.listByProject(
      "user-002",
      "project-001"
    );

    assert.equal(results.length, 0);
  });
});


test("supports pagination without duplicate records", () => {
  withStore(store => {
    for (let index = 1; index <= 5; index++) {
      store.create(validInput({
        planId: `pagination-plan-${index}`
      }));
    }

    const firstPage = store.listByProject(
      "user-001",
      "project-001",
      {
        limit: 2,
        offset: 0
      }
    );

    const secondPage = store.listByProject(
      "user-001",
      "project-001",
      {
        limit: 2,
        offset: 2
      }
    );

    assert.equal(firstPage.length, 2);
    assert.equal(secondPage.length, 2);

    const firstIds = new Set(
      firstPage.map(item => item.id)
    );

    for (const item of secondPage) {
      assert.equal(firstIds.has(item.id), false);
    }
  });
});


test("uses the default pagination limit", () => {
  withStore(store => {
    for (let index = 1; index <= 30; index++) {
      store.create(validInput({
        planId: `default-page-${index}`
      }));
    }

    const results = store.listByProject(
      "user-001",
      "project-001"
    );

    assert.equal(results.length, 25);
  });
});


test("counts migration history by project", () => {
  withStore(store => {
    store.create(validInput({
      planId: "count-plan-1"
    }));

    store.create(validInput({
      planId: "count-plan-2"
    }));

    store.create(validInput({
      planId: "count-plan-3",
      projectId: "project-002"
    }));

    assert.equal(
      store.countByProject(
        "user-001",
        "project-001"
      ),
      2
    );

    assert.equal(
      store.countByProject(
        "user-001",
        "project-002"
      ),
      1
    );
  });
});


test("rejects invalid pagination limits", () => {
  withStore(store => {
    assertErrorCode(
      () => store.listByProject(
        "user-001",
        "project-001",
        {
          limit: 101
        }
      ),
      "INVALID_INPUT"
    );
  });
});


test("rejects invalid pagination offsets", () => {
  withStore(store => {
    assertErrorCode(
      () => store.listByProject(
        "user-001",
        "project-001",
        {
          offset: -1
        }
      ),
      "INVALID_INPUT"
    );
  });
});


// --------------------------------------------------
// 8. DATABASE PERSISTENCE
// --------------------------------------------------

test("preserves migration history after reopening the database", () => {
  const fixture = createTestStore();

  try {
    fixture.store.create(validInput());

    fixture.store.close();

    const reopenedStore =
      new DatabaseShardMigrationHistory({
        databasePath: fixture.databasePath
      });

    try {
      const retrieved = reopenedStore.getByPlanId(
        "plan-001",
        "user-001"
      );

      assert.ok(retrieved);
      assert.equal(retrieved.planId, "plan-001");
      assert.equal(retrieved.status, "PLANNED");
      assert.deepEqual(retrieved.metadata, {
        purpose: "migration-test"
      });
    } finally {
      reopenedStore.close();
    }
  } finally {
    fixture.store.close();

    rmSync(fixture.directory, {
      recursive: true,
      force: true
    });
  }
});


// --------------------------------------------------
// 9. DATABASE LIFECYCLE
// --------------------------------------------------

test("closes the migration history database", () => {
  const fixture = createTestStore();

  try {
    const result = fixture.store.close();

    assert.equal(result.success, true);
    assert.equal(result.alreadyClosed, false);
    assert.equal(fixture.store.closed, true);
  } finally {
    fixture.store.close();

    rmSync(fixture.directory, {
      recursive: true,
      force: true
    });
  }
});


test("handles repeated close calls safely", () => {
  const fixture = createTestStore();

  try {
    const first = fixture.store.close();
    const second = fixture.store.close();

    assert.equal(first.alreadyClosed, false);
    assert.equal(second.alreadyClosed, true);
    assert.equal(second.success, true);
  } finally {
    fixture.store.close();

    rmSync(fixture.directory, {
      recursive: true,
      force: true
    });
  }
});


test("rejects operations after the store is closed", () => {
  const fixture = createTestStore();

  try {
    fixture.store.close();

    assertErrorCode(
      () => fixture.store.create(validInput()),
      "STORE_CLOSED"
    );

    assertErrorCode(
      () => fixture.store.getByPlanId(
        "plan-001",
        "user-001"
      ),
      "STORE_CLOSED"
    );

    assertErrorCode(
      () => fixture.store.listByProject(
        "user-001",
        "project-001"
      ),
      "STORE_CLOSED"
    );

    assertErrorCode(
      () => fixture.store.countByProject(
        "user-001",
        "project-001"
      ),
      "STORE_CLOSED"
    );
  } finally {
    fixture.store.close();

    rmSync(fixture.directory, {
      recursive: true,
      force: true
    });
  }
});


// --------------------------------------------------
// FINAL TEST REPORT
// --------------------------------------------------

console.log(
  "BALABASE DATABASE SHARD MIGRATION HISTORY TESTS LOADED"
);


test("watermarks migration history writes and persists them across restart", () => {
  const fixture = createTestStore();
  try {
    const { store, databasePath } = fixture;
    const created = store.create(validInput({ status: "FAILED" }));
    assert.equal(store.watermark.read().sequence, 1);
    store.update(created.planId, created.userId, { status: "FAILED" });
    assert.equal(store.watermark.read().sequence, 2);
    store.recordRecoveryEvent(created.planId, created.userId, created.projectId, "actor-001", "SOURCE_CHECKED", { checked: true });
    assert.equal(store.watermark.read().sequence, 3);
    const claimResult = store.claimRecoveryAssessment(created.planId, created.userId, created.projectId, "actor-001", { leaseMs: 10000 });
    assert.equal(store.watermark.read().sequence, 4);
    store.releaseRecoveryAssessment(created.planId, created.userId, created.projectId, "actor-001", claimResult.claim.claimId);
    assert.equal(store.watermark.read().sequence, 5);
    store.close();
    const reopened = new DatabaseShardMigrationHistory({ databasePath });
    assert.equal(reopened.watermark.read().sequence, 5);
    reopened.close();
  } finally {
    rmSync(fixture.directory, { recursive: true, force: true });
  }
});
