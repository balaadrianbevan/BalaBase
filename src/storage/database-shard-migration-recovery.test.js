
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY TESTS
 * Module: Persistent Recovery Claims, Leases and Audit Events
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Tests:
 * - Recovery claim eligibility
 * - Persistent recovery claims
 * - Lease expiration and reclamation
 * - Concurrent claim protection
 * - User and project isolation
 * - Recovery event validation
 * - Audit event persistence
 * - Authorized claim release
 *
 * These tests do not execute migrations or modify
 * actual user database records.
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

function createTestEnvironment() {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "balabase-recovery-test-")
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

function createMigration(store, overrides = {}) {
  return store.create({
    planId: "recovery-plan-001",
    userId: "user-001",
    projectId: "project-001",
    sourceShardId: "shard-source",
    destinationShardId: "shard-destination",
    status: "RUNNING",
    ...overrides
  });
}

function assertErrorCode(callback, expectedCode) {
  assert.throws(
    callback,
    error => {
      assert.ok(
        error instanceof DatabaseShardMigrationHistoryError
      );

      assert.equal(error.code, expectedCode);

      return true;
    }
  );
}

function withStore(callback) {
  const environment = createTestEnvironment();

  try {
    callback(environment.store, environment);
  } finally {
    try {
      environment.store.close();
    } catch {
      // Store may already have been closed by the test.
    }

    rmSync(environment.directory, {
      recursive: true,
      force: true
    });
  }
}

test(
  "recovery claim succeeds for an eligible RUNNING migration",
  () => {
    withStore(store => {
      createMigration(store);

      const result = store.claimRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001"
      );

      assert.equal(result.assessmentOnly, true);
      assert.ok(result.claim.claimId);
      assert.equal(
        result.claim.planId,
        "recovery-plan-001"
      );
      assert.equal(
        result.claim.userId,
        "user-001"
      );
      assert.equal(
        result.claim.projectId,
        "project-001"
      );
      assert.equal(
        result.claim.actorId,
        "actor-001"
      );
      assert.equal(result.claim.expired, false);

      assert.equal(
        result.event.eventType,
        "ASSESSMENT_STARTED"
      );

      assert.equal(
        result.event.details.assessmentOnly,
        true
      );
    });
  }
);

test(
  "recovery claim rejects terminal migration statuses",
  () => {
    withStore(store => {
      createMigration(store, {
        status: "COPIED_AND_VERIFIED"
      });

      assertErrorCode(
        () => store.claimRecoveryAssessment(
          "recovery-plan-001",
          "user-001",
          "project-001",
          "actor-001"
        ),
        "RECOVERY_NOT_ELIGIBLE"
      );
    });
  }
);

test(
  "recovery claim rejects missing or mismatched ownership",
  () => {
    withStore(store => {
      createMigration(store);

      assertErrorCode(
        () => store.claimRecoveryAssessment(
          "recovery-plan-001",
          "different-user",
          "project-001",
          "actor-001"
        ),
        "HISTORY_NOT_FOUND"
      );

      assertErrorCode(
        () => store.claimRecoveryAssessment(
          "recovery-plan-001",
          "user-001",
          "different-project",
          "actor-001"
        ),
        "HISTORY_NOT_FOUND"
      );

      assert.equal(
        store.getRecoveryAssessmentClaim(
          "recovery-plan-001",
          "user-001",
          "project-001"
        ),
        null
      );
    });
  }
);

test(
  "a second active recovery claim is rejected",
  () => {
    withStore(store => {
      createMigration(store);

      const first = store.claimRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001"
      );

      assert.ok(first.claim.claimId);

      assertErrorCode(
        () => store.claimRecoveryAssessment(
          "recovery-plan-001",
          "user-001",
          "project-001",
          "actor-002"
        ),
        "RECOVERY_ALREADY_CLAIMED"
      );

      const current = store.getRecoveryAssessmentClaim(
        "recovery-plan-001",
        "user-001",
        "project-001"
      );

      assert.equal(
        current.claimId,
        first.claim.claimId
      );
    });
  }
);

test(
  "expired recovery claim can be reclaimed",
  () => {
    withStore(store => {
      createMigration(store);

      const first = store.claimRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001"
      );

      // Simulate expiration directly in the isolated test DB.
      // Production callers cannot choose the lease timestamp.
      store.database.prepare(`
        UPDATE shard_migration_recovery_claims
        SET expires_at = ?
        WHERE plan_id = ?
      `).run(
        new Date(Date.now() - 10_000).toISOString(),
        "recovery-plan-001"
      );

      const previous = store.getRecoveryAssessmentClaim(
        "recovery-plan-001",
        "user-001",
        "project-001"
      );

      assert.equal(previous.expired, true);

      const second = store.claimRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-002"
      );

      assert.notEqual(
        second.claim.claimId,
        first.claim.claimId
      );

      assert.equal(
        second.claim.actorId,
        "actor-002"
      );

      assert.equal(second.claim.expired, false);
    });
  }
);

test(
  "recovery lease duration is validated",
  () => {
    withStore(store => {
      createMigration(store);

      for (const leaseMs of [
        0,
        100,
        4_999,
        300_001,
        -1,
        1.5,
        "5000"
      ]) {
        assertErrorCode(
          () => store.claimRecoveryAssessment(
            "recovery-plan-001",
            "user-001",
            "project-001",
            "actor-001",
            { leaseMs }
          ),
          "INVALID_INPUT"
        );
      }
    });
  }
);

test(
  "recovery events are isolated by user and project",
  () => {
    withStore(store => {
      createMigration(store);

      const event = store.recordRecoveryEvent(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001",
        "SOURCE_CHECKED",
        {
          check: "read-only",
          verified: true
        }
      );

      assert.equal(event.eventType, "SOURCE_CHECKED");
      assert.equal(event.actorId, "actor-001");
      assert.deepEqual(event.details, {
        check: "read-only",
        verified: true
      });

      assert.equal(
        store.listRecoveryEvents(
          "recovery-plan-001",
          "different-user",
          "project-001"
        ).length,
        0
      );

      assert.equal(
        store.listRecoveryEvents(
          "recovery-plan-001",
          "user-001",
          "different-project"
        ).length,
        0
      );

      assertErrorCode(
        () => store.recordRecoveryEvent(
          "recovery-plan-001",
          "different-user",
          "project-001",
          "actor-001",
          "SOURCE_CHECKED"
        ),
        "HISTORY_NOT_FOUND"
      );
    });
  }
);

test(
  "unsupported recovery event types are rejected",
  () => {
    withStore(store => {
      createMigration(store);

      assertErrorCode(
        () => store.recordRecoveryEvent(
          "recovery-plan-001",
          "user-001",
          "project-001",
          "actor-001",
          "DELETE_SOURCE_RECORDS"
        ),
        "INVALID_EVENT_TYPE"
      );
    });
  }
);

test(
  "oversized recovery event details are rejected",
  () => {
    withStore(store => {
      createMigration(store);

      assertErrorCode(
        () => store.recordRecoveryEvent(
          "recovery-plan-001",
          "user-001",
          "project-001",
          "actor-001",
          "SOURCE_CHECKED",
          {
            evidence: "x".repeat(20_000)
          }
        ),
        "EVENT_DETAILS_TOO_LARGE"
      );
    });
  }
);

test(
  "claim release requires the correct claim and actor",
  () => {
    withStore(store => {
      createMigration(store);

      const result = store.claimRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001"
      );

      const claimId = result.claim.claimId;

      assertErrorCode(
        () => store.releaseRecoveryAssessment(
          "recovery-plan-001",
          "user-001",
          "project-001",
          "actor-002",
          claimId
        ),
        "RECOVERY_CLAIM_NOT_FOUND"
      );

      assertErrorCode(
        () => store.releaseRecoveryAssessment(
          "recovery-plan-001",
          "user-001",
          "project-001",
          "actor-001",
          "wrong-claim-id"
        ),
        "RECOVERY_CLAIM_NOT_FOUND"
      );

      const released = store.releaseRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001",
        claimId
      );

      assert.equal(released.success, true);
      assert.equal(released.released, true);
      assert.equal(
        released.event.eventType,
        "ASSESSMENT_RELEASED"
      );

      assert.equal(
        store.getRecoveryAssessmentClaim(
          "recovery-plan-001",
          "user-001",
          "project-001"
        ),
        null
      );
    });
  }
);

test(
  "recovery events persist after the store is reopened",
  () => {
    const environment = createTestEnvironment();

    try {
      createMigration(environment.store);

      environment.store.recordRecoveryEvent(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001",
        "DESTINATION_CHECKED",
        {
          check: "read-only",
          result: "verified"
        }
      );

      environment.store.close();

      const reopened = new DatabaseShardMigrationHistory({
        databasePath: environment.databasePath
      });

      try {
        const events = reopened.listRecoveryEvents(
          "recovery-plan-001",
          "user-001",
          "project-001"
        );

        assert.equal(events.length, 1);
        assert.equal(
          events[0].eventType,
          "DESTINATION_CHECKED"
        );
        assert.deepEqual(events[0].details, {
          check: "read-only",
          result: "verified"
        });

        assert.ok(events[0].createdAt);
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(environment.directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "recovery claim and audit event persist after reopening",
  () => {
    const environment = createTestEnvironment();

    try {
      createMigration(environment.store);

      const result = environment.store.claimRecoveryAssessment(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001"
      );

      const claimId = result.claim.claimId;

      environment.store.close();

      const reopened = new DatabaseShardMigrationHistory({
        databasePath: environment.databasePath
      });

      try {
        const claim = reopened.getRecoveryAssessmentClaim(
          "recovery-plan-001",
          "user-001",
          "project-001"
        );

        assert.equal(claim.claimId, claimId);
        assert.equal(claim.actorId, "actor-001");

        const events = reopened.listRecoveryEvents(
          "recovery-plan-001",
          "user-001",
          "project-001"
        );

        assert.ok(
          events.some(
            event => event.eventType === "ASSESSMENT_STARTED"
          )
        );
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(environment.directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "recovery event pagination validates its limits",
  () => {
    withStore(store => {
      createMigration(store);

      store.recordRecoveryEvent(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001",
        "SOURCE_CHECKED"
      );

      store.recordRecoveryEvent(
        "recovery-plan-001",
        "user-001",
        "project-001",
        "actor-001",
        "DESTINATION_CHECKED"
      );

      const firstPage = store.listRecoveryEvents(
        "recovery-plan-001",
        "user-001",
        "project-001",
        { limit: 1, offset: 0 }
      );

      const secondPage = store.listRecoveryEvents(
        "recovery-plan-001",
        "user-001",
        "project-001",
        { limit: 1, offset: 1 }
      );

      assert.equal(firstPage.length, 1);
      assert.equal(secondPage.length, 1);

      assert.notEqual(
        firstPage[0].id,
        secondPage[0].id
      );

      assertErrorCode(
        () => store.listRecoveryEvents(
          "recovery-plan-001",
          "user-001",
          "project-001",
          { limit: 0 }
        ),
        "INVALID_INPUT"
      );

      assertErrorCode(
        () => store.listRecoveryEvents(
          "recovery-plan-001",
          "user-001",
          "project-001",
          { limit: 101 }
        ),
        "INVALID_INPUT"
      );
    });
  }
);

test(
  "recovery assessment cannot claim a nonexistent migration",
  () => {
    withStore(store => {
      assertErrorCode(
        () => store.claimRecoveryAssessment(
          "missing-plan",
          "user-001",
          "project-001",
          "actor-001"
        ),
        "HISTORY_NOT_FOUND"
      );
    });
  }
);
