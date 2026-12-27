
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY AUDIT STORE TESTS
 * Module: Persistent SQLite Recovery Audit Store Tests
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Database initialization and connection health.
 * - Audit event validation.
 * - Metadata validation and size limits.
 * - Persistent storage after reopening.
 * - Actor and project isolation.
 * - Scoped retrieval and pagination.
 * - Immutable audit records.
 * - Safe closing behaviour.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import {
  tmpdir
} from "node:os";

import {
  join
} from "node:path";

import {
  DatabaseShardMigrationRecoveryAuditStore,
  DatabaseShardMigrationRecoveryAuditStoreError
} from "./database-shard-migration-recovery-audit-store.js";

function createStore(t) {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-audit-test-")
  );

  const databasePath = join(
    directory,
    "audit.sqlite"
  );

  const store =
    new DatabaseShardMigrationRecoveryAuditStore({
      databasePath
    });

  t.after(() => {
    try {
      store.close();
    } catch {
      // The store may already be closed.
    }

    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  return {
    store,
    databasePath,
    directory
  };
}

function validEvent(overrides = {}) {
  return {
    actorUserId: "user-001",
    projectId: "project-001",
    resourceId: "migration-001",
    eventType:
      "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
    permission: "project:update",
    decision: "AUTHORIZED",
    outcome: "REQUESTED",
    metadata: {
      sourceShard: "shard-a",
      destinationShard: "shard-b"
    },
    ...overrides
  };
}

function expectStoreError(callback, expectedCode) {
  assert.throws(
    callback,
    error => {
      assert.ok(
        error instanceof
          DatabaseShardMigrationRecoveryAuditStoreError
      );

      assert.equal(error.code, expectedCode);

      return true;
    }
  );
}

test(
  "initializes the audit database successfully",
  t => {
    const { store } = createStore(t);

    assert.equal(store.checkConnection(), true);
    assert.equal(store.closed, false);
  }
);

test(
  "rejects an invalid database path",
  () => {
    expectStoreError(
      () => {
        new DatabaseShardMigrationRecoveryAuditStore({
          databasePath: ""
        });
      },
      "INVALID_DATABASE_PATH"
    );
  }
);

test(
  "writes a valid audit event",
  t => {
    const { store } = createStore(t);

    const record = store.write(validEvent());

    assert.ok(record.id);
    assert.equal(record.actorUserId, "user-001");
    assert.equal(record.projectId, "project-001");
    assert.equal(record.resourceId, "migration-001");

    assert.equal(
      record.eventType,
      "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED"
    );

    assert.equal(record.permission, "project:update");
    assert.equal(record.decision, "AUTHORIZED");
    assert.equal(record.outcome, "REQUESTED");

    assert.deepEqual(record.metadata, {
      sourceShard: "shard-a",
      destinationShard: "shard-b"
    });

    assert.ok(record.createdAt);
    assert.equal(Object.isFrozen(record), true);
  }
);

test(
  "defaults an omitted outcome to REQUESTED",
  t => {
    const { store } = createStore(t);

    const event = validEvent();
    delete event.outcome;

    const record = store.write(event);

    assert.equal(record.outcome, "REQUESTED");
  }
);

test(
  "accepts all supported recovery event types",
  t => {
    const { store } = createStore(t);

    const eventTypes = [
      "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
      "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED",
      "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED",
      "DATABASE_SHARD_MIGRATION_RECOVERY_DENIED"
    ];

    for (const eventType of eventTypes) {
      const record = store.write(
        validEvent({ eventType })
      );

      assert.equal(record.eventType, eventType);
    }
  }
);

test(
  "rejects an invalid event type",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          eventType: "UNKNOWN_EVENT"
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects an invalid authorization decision",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          decision: "MAYBE"
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects an invalid recovery outcome",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          outcome: "IN_PROGRESS"
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects missing actor identity",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          actorUserId: ""
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects missing project identity",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          projectId: ""
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects missing resource identity",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          resourceId: ""
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects missing permission",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          permission: ""
        })
      ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects metadata that is not an object",
  t => {
    const { store } = createStore(t);

    for (const metadata of [
      "invalid",
      123,
      true,
      []
    ]) {
      expectStoreError(
        () => store.write(
          validEvent({ metadata })
        ),
        "INVALID_AUDIT_METADATA"
      );
    }
  }
);

test(
  "rejects metadata that cannot be serialized",
  t => {
    const { store } = createStore(t);

    const metadata = {};
    metadata.self = metadata;

    expectStoreError(
      () => store.write(
        validEvent({ metadata })
      ),
      "INVALID_AUDIT_METADATA"
    );
  }
);

test(
  "rejects metadata exceeding 16 KB",
  t => {
    const { store } = createStore(t);

    expectStoreError(
      () => store.write(
        validEvent({
          metadata: {
            description: "x".repeat(17000)
          }
        })
      ),
      "AUDIT_METADATA_TOO_LARGE"
    );
  }
);

test(
  "supports optional error codes",
  t => {
    const { store } = createStore(t);

    const record = store.write(
      validEvent({
        eventType:
          "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED",
        outcome: "FAILED",
        errorCode: "RECOVERY_CONFLICT"
      })
    );

    assert.equal(
      record.errorCode,
      "RECOVERY_CONFLICT"
    );
  }
);

test(
  "persists records after closing and reopening",
  t => {
    const {
      store,
      databasePath
    } = createStore(t);

    const original = store.write(validEvent());

    store.close();

    const reopened =
      new DatabaseShardMigrationRecoveryAuditStore({
        databasePath
      });

    t.after(() => reopened.close());

    const recovered = reopened.getById(
      original.id,
      "user-001",
      "project-001"
    );

    assert.ok(recovered);
    assert.equal(recovered.id, original.id);
    assert.equal(
      recovered.resourceId,
      original.resourceId
    );

    assert.deepEqual(
      recovered.metadata,
      original.metadata
    );
  }
);

test(
  "prevents retrieval by another actor",
  t => {
    const { store } = createStore(t);

    const record = store.write(validEvent());

    const result = store.getById(
      record.id,
      "another-user",
      "project-001"
    );

    assert.equal(result, null);
  }
);

test(
  "prevents retrieval from another project",
  t => {
    const { store } = createStore(t);

    const record = store.write(validEvent());

    const result = store.getById(
      record.id,
      "user-001",
      "another-project"
    );

    assert.equal(result, null);
  }
);

test(
  "returns null for an unknown audit ID",
  t => {
    const { store } = createStore(t);

    assert.equal(
      store.getById(
        "unknown-audit-id",
        "user-001",
        "project-001"
      ),
      null
    );
  }
);

test(
  "lists records only within actor and project scope",
  t => {
    const { store } = createStore(t);

    store.write(validEvent());

    store.write(
      validEvent({
        resourceId: "migration-002"
      })
    );

    store.write(
      validEvent({
        actorUserId: "another-user",
        resourceId: "migration-003"
      })
    );

    store.write(
      validEvent({
        projectId: "another-project",
        resourceId: "migration-004"
      })
    );

    const records = store.listByProject(
      "user-001",
      "project-001"
    );

    assert.equal(records.length, 2);

    assert.ok(
      records.every(
        record =>
          record.actorUserId === "user-001" &&
          record.projectId === "project-001"
      )
    );
  }
);

test(
  "supports pagination",
  t => {
    const { store } = createStore(t);

    for (let index = 0; index < 5; index += 1) {
      store.write(
        validEvent({
          resourceId: `migration-${index}`
        })
      );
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
      firstPage.map(record => record.id)
    );

    assert.ok(
      secondPage.every(
        record => !firstIds.has(record.id)
      )
    );
  }
);

test(
  "rejects invalid pagination limits",
  t => {
    const { store } = createStore(t);

    for (const limit of [
      0,
      -1,
      501,
      1.5,
      Number.NaN
    ]) {
      expectStoreError(
        () => store.listByProject(
          "user-001",
          "project-001",
          { limit }
        ),
        "INVALID_PAGINATION"
      );
    }
  }
);

test(
  "rejects invalid pagination offsets",
  t => {
    const { store } = createStore(t);

    for (const offset of [
      -1,
      1.5,
      Number.NaN
    ]) {
      expectStoreError(
        () => store.listByProject(
          "user-001",
          "project-001",
          { offset }
        ),
        "INVALID_PAGINATION"
      );
    }
  }
);

test(
  "counts records within actor and project scope",
  t => {
    const { store } = createStore(t);

    store.write(validEvent());

    store.write(
      validEvent({
        resourceId: "migration-002"
      })
    );

    store.write(
      validEvent({
        actorUserId: "another-user"
      })
    );

    assert.equal(
      store.countByProject(
        "user-001",
        "project-001"
      ),
      2
    );

    assert.equal(
      store.countByProject(
        "another-user",
        "project-001"
      ),
      1
    );
  }
);

test(
  "prevents SQL updates to audit records",
  t => {
    const { store } = createStore(t);

    const record = store.write(validEvent());

    assert.throws(() => {
      store.database.prepare(`
        UPDATE database_shard_migration_recovery_audit
        SET outcome = 'FAILED'
        WHERE id = ?
      `).run(record.id);
    });
  }
);

test(
  "prevents SQL deletion of audit records",
  t => {
    const { store } = createStore(t);

    const record = store.write(validEvent());

    assert.throws(() => {
      store.database.prepare(`
        DELETE FROM database_shard_migration_recovery_audit
        WHERE id = ?
      `).run(record.id);
    });

    assert.ok(
      store.getById(
        record.id,
        "user-001",
        "project-001"
      )
    );
  }
);

test(
  "closes safely more than once",
  t => {
    const { store } = createStore(t);

    store.close();

    assert.equal(store.closed, true);

    assert.doesNotThrow(() => store.close());
  }
);

test(
  "rejects operations after closing",
  t => {
    const { store } = createStore(t);

    store.close();

    expectStoreError(
      () => store.write(validEvent()),
      "AUDIT_STORE_CLOSED"
    );

    expectStoreError(
      () => store.checkConnection(),
      "AUDIT_STORE_CLOSED"
    );

    expectStoreError(
      () => store.listByProject(
        "user-001",
        "project-001"
      ),
      "AUDIT_STORE_CLOSED"
    );
  }
);
