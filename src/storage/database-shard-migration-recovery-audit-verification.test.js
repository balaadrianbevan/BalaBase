
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY AUDIT VERIFICATION TESTS
 * Module: Persistent Audit Store Security and Integrity Tests
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Persistent audit record creation.
 * - Append-only database protection.
 * - Actor and project isolation.
 * - Record retrieval and pagination.
 * - Input and metadata validation.
 * - Database health checks.
 * - Safe storage closure.
 * - Persistence across database reopen.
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

const USER_ID = "user-audit-test-001";
const OTHER_USER_ID = "user-audit-test-002";

const PROJECT_ID = "project-audit-test-001";
const OTHER_PROJECT_ID = "project-audit-test-002";

const RESOURCE_ID = "migration-plan-audit-001";

const EVENT_TYPE =
  "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED";

const PERMISSION = "PROJECT_UPDATE";

function createDatabasePath(t) {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-recovery-audit-")
  );

  t.after(() => {
    rmSync(directory, {
      recursive: true,
      force: true
    });
  });

  return join(
    directory,
    "recovery-audit.sqlite"
  );
}

function createStore(t) {
  const databasePath = createDatabasePath(t);

  const store =
    new DatabaseShardMigrationRecoveryAuditStore({
      databasePath
    });

  t.after(() => {
    store.close();
  });

  return {
    store,
    databasePath
  };
}

function createEvent(overrides = {}) {
  return {
    actorUserId: USER_ID,
    projectId: PROJECT_ID,
    resourceId: RESOURCE_ID,
    eventType: EVENT_TYPE,
    permission: PERMISSION,
    decision: "AUTHORIZED",
    outcome: "REQUESTED",
    ...overrides
  };
}

function assertStoreError(
  callback,
  expectedCode
) {
  assert.throws(
    callback,
    error => {
      assert.ok(
        error instanceof
          DatabaseShardMigrationRecoveryAuditStoreError
      );

      assert.equal(
        error.code,
        expectedCode
      );

      return true;
    }
  );
}

/* --------------------------------------------------
   CONSTRUCTION TESTS
-------------------------------------------------- */

test(
  "creates a persistent audit database",
  t => {
    const {
      store
    } = createStore(t);

    assert.ok(store.database);
    assert.equal(store.closed, false);
  }
);

test(
  "rejects an invalid database path",
  () => {
    assertStoreError(
      () =>
        new DatabaseShardMigrationRecoveryAuditStore({
          databasePath: " "
        }),
      "INVALID_DATABASE_PATH"
    );
  }
);

/* --------------------------------------------------
   AUDIT RECORD CREATION TESTS
-------------------------------------------------- */

test(
  "writes a valid recovery audit record",
  t => {
    const {
      store
    } = createStore(t);

    const record = store.write(
      createEvent()
    );

    assert.ok(record.id);

    assert.equal(
      record.actorUserId,
      USER_ID
    );

    assert.equal(
      record.projectId,
      PROJECT_ID
    );

    assert.equal(
      record.resourceId,
      RESOURCE_ID
    );

    assert.equal(
      record.eventType,
      EVENT_TYPE
    );

    assert.equal(
      record.permission,
      PERMISSION
    );

    assert.equal(
      record.decision,
      "AUTHORIZED"
    );

    assert.equal(
      record.outcome,
      "REQUESTED"
    );

    assert.ok(record.createdAt);
  }
);

test(
  "generates unique audit record identifiers",
  t => {
    const {
      store
    } = createStore(t);

    const first = store.write(
      createEvent()
    );

    const second = store.write(
      createEvent({
        outcome: "SUCCEEDED",
        eventType:
          "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED"
      })
    );

    assert.notEqual(
      first.id,
      second.id
    );
  }
);

test(
  "defaults an omitted outcome to REQUESTED",
  t => {
    const {
      store
    } = createStore(t);

    const event = createEvent();

    delete event.outcome;

    const record = store.write(event);

    assert.equal(
      record.outcome,
      "REQUESTED"
    );
  }
);

test(
  "stores and retrieves metadata",
  t => {
    const {
      store
    } = createStore(t);

    const metadata = {
      sourceShard: "shard-a",
      destinationShard: "shard-b",
      verification: "pending"
    };

    const record = store.write(
      createEvent({
        metadata
      })
    );

    assert.deepEqual(
      record.metadata,
      metadata
    );
  }
);

test(
  "returns an immutable audit record object",
  t => {
    const {
      store
    } = createStore(t);

    const record = store.write(
      createEvent()
    );

    assert.equal(
      Object.isFrozen(record),
      true
    );
  }
);

/* --------------------------------------------------
   APPEND-ONLY DATABASE PROTECTION TESTS
-------------------------------------------------- */

test(
  "prevents direct SQL updates to audit records",
  t => {
    const {
      store
    } = createStore(t);

    const record = store.write(
      createEvent()
    );

    assert.throws(
      () => {
        store.database.prepare(`
          UPDATE database_shard_migration_recovery_audit
          SET outcome = ?
          WHERE id = ?
        `).run(
          "FAILED",
          record.id
        );
      },
      /immutable/i
    );

    const unchanged = store.getById(
      record.id,
      USER_ID,
      PROJECT_ID
    );

    assert.equal(
      unchanged.outcome,
      "REQUESTED"
    );
  }
);

test(
  "prevents direct SQL deletion of audit records",
  t => {
    const {
      store
    } = createStore(t);

    const record = store.write(
      createEvent()
    );

    assert.throws(
      () => {
        store.database.prepare(`
          DELETE FROM database_shard_migration_recovery_audit
          WHERE id = ?
        `).run(record.id);
      },
      /cannot be deleted/i
    );

    assert.ok(
      store.getById(
        record.id,
        USER_ID,
        PROJECT_ID
      )
    );
  }
);

/* --------------------------------------------------
   ACTOR AND PROJECT ISOLATION TESTS
-------------------------------------------------- */

test(
  "retrieves a record only for its correct actor and project",
  t => {
    const {
      store
    } = createStore(t);

    const record = store.write(
      createEvent()
    );

    assert.ok(
      store.getById(
        record.id,
        USER_ID,
        PROJECT_ID
      )
    );

    assert.equal(
      store.getById(
        record.id,
        OTHER_USER_ID,
        PROJECT_ID
      ),
      null
    );

    assert.equal(
      store.getById(
        record.id,
        USER_ID,
        OTHER_PROJECT_ID
      ),
      null
    );
  }
);

test(
  "does not expose another actor's records in project listings",
  t => {
    const {
      store
    } = createStore(t);

    store.write(
      createEvent()
    );

    const records = store.listByProject(
      OTHER_USER_ID,
      PROJECT_ID
    );

    assert.equal(
      records.length,
      0
    );
  }
);

test(
  "does not expose records from another project",
  t => {
    const {
      store
    } = createStore(t);

    store.write(
      createEvent()
    );

    const records = store.listByProject(
      USER_ID,
      OTHER_PROJECT_ID
    );

    assert.equal(
      records.length,
      0
    );
  }
);

test(
  "counts records only within the requested actor and project",
  t => {
    const {
      store
    } = createStore(t);

    store.write(
      createEvent()
    );

    store.write(
      createEvent({
        resourceId: "migration-plan-audit-002"
      })
    );

    store.write(
      createEvent({
        actorUserId: OTHER_USER_ID
      })
    );

    store.write(
      createEvent({
        projectId: OTHER_PROJECT_ID
      })
    );

    assert.equal(
      store.countByProject(
        USER_ID,
        PROJECT_ID
      ),
      2
    );

    assert.equal(
      store.countByProject(
        OTHER_USER_ID,
        PROJECT_ID
      ),
      1
    );

    assert.equal(
      store.countByProject(
        USER_ID,
        OTHER_PROJECT_ID
      ),
      1
    );
  }
);

/* --------------------------------------------------
   PAGINATION TESTS
-------------------------------------------------- */

test(
  "limits the number of returned audit records",
  t => {
    const {
      store
    } = createStore(t);

    for (let index = 0; index < 5; index += 1) {
      store.write(
        createEvent({
          resourceId: `migration-plan-${index}`
        })
      );
    }

    const records = store.listByProject(
      USER_ID,
      PROJECT_ID,
      {
        limit: 2
      }
    );

    assert.equal(
      records.length,
      2
    );
  }
);

test(
  "supports offset pagination without duplicate records",
  t => {
    const {
      store
    } = createStore(t);

    for (let index = 0; index < 5; index += 1) {
      store.write(
        createEvent({
          resourceId: `migration-page-${index}`
        })
      );
    }

    const firstPage = store.listByProject(
      USER_ID,
      PROJECT_ID,
      {
        limit: 2,
        offset: 0
      }
    );

    const secondPage = store.listByProject(
      USER_ID,
      PROJECT_ID,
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

    for (const record of secondPage) {
      assert.equal(
        firstIds.has(record.id),
        false
      );
    }
  }
);

test(
  "rejects invalid pagination limits",
  t => {
    const {
      store
    } = createStore(t);

    for (const limit of [
      0,
      -1,
      501,
      1.5,
      Number.NaN
    ]) {
      assertStoreError(
        () =>
          store.listByProject(
            USER_ID,
            PROJECT_ID,
            {
              limit
            }
          ),
        "INVALID_PAGINATION"
      );
    }
  }
);

test(
  "rejects invalid pagination offsets",
  t => {
    const {
      store
    } = createStore(t);

    for (const offset of [
      -1,
      1.5,
      Number.NaN
    ]) {
      assertStoreError(
        () =>
          store.listByProject(
            USER_ID,
            PROJECT_ID,
            {
              offset
            }
          ),
        "INVALID_PAGINATION"
      );
    }
  }
);

/* --------------------------------------------------
   INPUT VALIDATION TESTS
-------------------------------------------------- */

test(
  "rejects a missing actor user ID",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            actorUserId: ""
          })
        ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects a missing project ID",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            projectId: ""
          })
        ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects a missing resource ID",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            resourceId: ""
          })
        ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects an unsupported event type",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            eventType: "UNKNOWN_EVENT"
          })
        ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects an unsupported authorization decision",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            decision: "UNAUTHORIZED_UNKNOWN"
          })
        ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects an unsupported recovery outcome",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            outcome: "UNRECOGNIZED"
          })
        ),
      "INVALID_AUDIT_INPUT"
    );
  }
);

test(
  "rejects non-object metadata",
  t => {
    const {
      store
    } = createStore(t);

    for (const metadata of [
      "invalid",
      123,
      true,
      []
    ]) {
      assertStoreError(
        () =>
          store.write(
            createEvent({
              metadata
            })
          ),
        "INVALID_AUDIT_METADATA"
      );
    }
  }
);

test(
  "rejects circular metadata",
  t => {
    const {
      store
    } = createStore(t);

    const metadata = {};
    metadata.self = metadata;

    assertStoreError(
      () =>
        store.write(
          createEvent({
            metadata
          })
        ),
      "INVALID_AUDIT_METADATA"
    );
  }
);

test(
  "rejects metadata exceeding the permitted size",
  t => {
    const {
      store
    } = createStore(t);

    assertStoreError(
      () =>
        store.write(
          createEvent({
            metadata: {
              information: "x".repeat(17000)
            }
          })
        ),
      "AUDIT_METADATA_TOO_LARGE"
    );
  }
);

/* --------------------------------------------------
   PERSISTENCE TESTS
-------------------------------------------------- */

test(
  "preserves audit records after closing and reopening the database",
  t => {
    const databasePath = createDatabasePath(t);

    const firstStore =
      new DatabaseShardMigrationRecoveryAuditStore({
        databasePath
      });

    const record = firstStore.write(
      createEvent()
    );

    firstStore.close();

    const secondStore =
      new DatabaseShardMigrationRecoveryAuditStore({
        databasePath
      });

    t.after(() => {
      secondStore.close();
    });

    const restored = secondStore.getById(
      record.id,
      USER_ID,
      PROJECT_ID
    );

    assert.ok(restored);

    assert.equal(
      restored.id,
      record.id
    );

    assert.equal(
      restored.resourceId,
      RESOURCE_ID
    );

    assert.equal(
      secondStore.countByProject(
        USER_ID,
        PROJECT_ID
      ),
      1
    );
  }
);

/* --------------------------------------------------
   DATABASE HEALTH TESTS
-------------------------------------------------- */

test(
  "reports a healthy database connection",
  t => {
    const {
      store
    } = createStore(t);

    assert.equal(
      store.checkConnection(),
      true
    );
  }
);

/* --------------------------------------------------
   STORAGE CLOSURE TESTS
-------------------------------------------------- */

test(
  "closes the audit store safely",
  t => {
    const {
      store
    } = createStore(t);

    store.close();

    assert.equal(
      store.closed,
      true
    );
  }
);

test(
  "allows repeated close calls",
  t => {
    const {
      store
    } = createStore(t);

    store.close();

    assert.doesNotThrow(
      () => store.close()
    );
  }
);

test(
  "rejects writes after the store is closed",
  t => {
    const {
      store
    } = createStore(t);

    store.close();

    assertStoreError(
      () => store.write(createEvent()),
      "AUDIT_STORE_CLOSED"
    );
  }
);

test(
  "rejects reads after the store is closed",
  t => {
    const {
      store
    } = createStore(t);

    store.close();

    assertStoreError(
      () =>
        store.listByProject(
          USER_ID,
          PROJECT_ID
        ),
      "AUDIT_STORE_CLOSED"
    );
  }
);

test(
  "rejects health checks after the store is closed",
  t => {
    const {
      store
    } = createStore(t);

    store.close();

    assertStoreError(
      () => store.checkConnection(),
      "AUDIT_STORE_CLOSED"
    );
  }
);
