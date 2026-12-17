
import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryAssessment,
  DatabaseShardMigrationRecoveryAssessmentError
} from "./database-shard-migration-recovery-assessment.js";

const checksum = "a".repeat(64);

function fixture(options = {}) {
  const events = [];
  const history = {
    planId: "plan-1",
    userId: "user-1",
    projectId: "project-1",
    sourceShardId: "shard-a",
    destinationShardId: "shard-b",
    status: "RUNNING",
    collectionCount: 2,
    recordCount: 4,
    checksum,
    metadata: {
      executionFencingToken: 1
    }
  };

  let claim = null;

  const historyStore = {
    closed: false,

    getByPlanId(planId, userId) {
      return planId === history.planId &&
        userId === history.userId
        ? history
        : null;
    },

    claimRecoveryAssessment(
      planId,
      userId,
      projectId,
      actorId
    ) {
      if (claim) {
        const error = new Error("Already claimed");
        error.code = "RECOVERY_ALREADY_CLAIMED";
        throw error;
      }

      claim = {
        claimId: "claim-1",
        planId,
        userId,
        projectId,
        actorId
      };

      return {
        assessmentOnly: true,
        claim
      };
    },

    recordRecoveryEvent(
      planId,
      userId,
      projectId,
      actorId,
      eventType,
      details
    ) {
      events.push({
        planId,
        userId,
        projectId,
        actorId,
        eventType,
        details
      });

      return events.at(-1);
    },

    releaseRecoveryAssessment(
      planId,
      userId,
      projectId,
      actorId,
      claimId
    ) {
      assert.equal(claimId, "claim-1");
      claim = null;

      return {
        success: true,
        released: true
      };
    }
  };

  const snapshot = {
    available: true,
    complete: true,
    collectionCount: 2,
    recordCount: 4,
    orphanRecordCount: 0,
    checksum
  };

  const storageInspector = {
    closed: false,

    inspectMigration() {
      if (options.inspectionError) {
        throw options.inspectionError;
      }

      return {
        source: {
          shardId: "shard-a",
          ...snapshot
        },
        destination: {
          shardId: "shard-b",
          ...snapshot
        },
        crossShardAtomicSnapshot: false,
        executorQuiescenceVerified: false,
        routingStateVerified: false,
        recordsModified: false,
        routingChanged: false
      };
    }
  };

  const executionCoordinator = {
    closed: false,

    getClaim() {
      return options.activeClaim ? {
        planId: "plan-1",
        ownerId: "user-1",
        fencingToken: 1,
        state: "ACTIVE"
      } : null;
    },

    getCompletion() {
      return options.completionReceipt ?? null;
    }
  };

  const service =
    new DatabaseShardMigrationRecoveryAssessment({
      historyStore,
      storageInspector,
      executionCoordinator
    });

  return {
    service,
    history,
    historyStore,
    storageInspector,
    executionCoordinator,
    events,
    getClaim: () => claim
  };
}

test("requires valid dependencies", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryAssessment(),
    error => error.code === "INVALID_HISTORY_STORE"
  );
});

test("requires trusted assessment identity", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.assess({
      planId: "plan-1",
      userId: "user-1"
    }),
    error => error.code === "INVALID_IDENTITY"
  );
});

test("rejects missing migration history", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.assess({
      planId: "missing",
      userId: "user-1",
      actorId: "admin-1"
    }),
    error => error.code === "HISTORY_NOT_FOUND"
  );
});

test("rejects non-recovery statuses", async () => {
  const f = fixture();
  f.history.status = "COPIED_AND_VERIFIED";

  await assert.rejects(
    f.service.assess({
      planId: "plan-1",
      userId: "user-1",
      actorId: "admin-1"
    }),
    error => error.code === "RECOVERY_NOT_ELIGIBLE"
  );
});

test("classifies matching snapshots without changing data", async () => {
  const f = fixture();

  const result = await f.service.assess({
    planId: "plan-1",
    userId: "user-1",
    actorId: "admin-1"
  });

  assert.equal(result.outcome, "VERIFIED_COPY");
  assert.equal(result.assessmentOnly, true);
  assert.equal(result.recordsModified, false);
  assert.equal(result.routingChanged, false);
  assert.equal(result.statusTransitionAllowed, false);
  assert.equal(result.automaticRecoveryAuthorized, false);
  assert.equal(result.retryAuthorized, false);
  assert.equal(result.deletionAuthorized, false);
  assert.equal(result.routingChangeAuthorized, false);

  assert.equal(f.getClaim(), null);

  assert.ok(
    f.events.some(event =>
      event.eventType === "ASSESSMENT_COMPLETED"
    )
  );
});

test("does not inspect while an execution claim exists", async () => {
  const f = fixture({ activeClaim: true });
  let inspections = 0;

  f.storageInspector.inspectMigration = () => {
    inspections += 1;
    throw new Error("Should not run");
  };

  const result = await f.service.assess({
    planId: "plan-1",
    userId: "user-1",
    actorId: "admin-1"
  });

  assert.equal(result.outcome, "UNKNOWN");
  assert.equal(result.executionClaimActive, true);
  assert.equal(inspections, 0);
  assert.equal(f.getClaim(), null);
});

test("inspection failure produces unknown evidence", async () => {
  const f = fixture({
    inspectionError: new Error("Inspection unavailable")
  });

  const result = await f.service.assess({
    planId: "plan-1",
    userId: "user-1",
    actorId: "admin-1"
  });

  assert.equal(result.outcome, "UNKNOWN");
  assert.equal(result.inspection, null);
  assert.ok(
    f.events.some(event =>
      event.eventType ===
      "MANUAL_INTERVENTION_REQUIRED"
    )
  );
  assert.equal(f.getClaim(), null);
});

test("records source and destination audit events", async () => {
  const f = fixture();

  await f.service.assess({
    planId: "plan-1",
    userId: "user-1",
    actorId: "admin-1"
  });

  assert.ok(
    f.events.some(event =>
      event.eventType === "SOURCE_CHECKED"
    )
  );

  assert.ok(
    f.events.some(event =>
      event.eventType === "DESTINATION_CHECKED"
    )
  );
});

test("releases assessment claim after successful assessment", async () => {
  const f = fixture();

  await f.service.assess({
    planId: "plan-1",
    userId: "user-1",
    actorId: "admin-1"
  });

  assert.equal(f.getClaim(), null);
});

test("rejects use after close", async () => {
  const f = fixture();

  f.service.close();

  await assert.rejects(
    f.service.assess({
      planId: "plan-1",
      userId: "user-1",
      actorId: "admin-1"
    }),
    error => error.code === "ASSESSMENT_SERVICE_CLOSED"
  );
});

test("does not close dependencies when service closes", () => {
  const f = fixture();

  f.service.close();

  assert.equal(f.historyStore.closed, false);
  assert.equal(f.storageInspector.closed, false);
  assert.equal(f.executionCoordinator.closed, false);
});
