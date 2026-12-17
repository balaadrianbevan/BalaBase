/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY SERVICE TESTS
 * Module: Read-Only Migration Recovery Assessment
 * Version: 1.0.0
 * Created: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * TEST COVERAGE:
 * - Constructor dependency validation.
 * - Matching and divergent shard evidence.
 * - Incomplete and failed inspections.
 * - Invalid inspection results.
 * - Recovery audit events.
 * - Assessment claim release.
 * - User and project isolation.
 * - Recovery eligibility.
 * - Failure handling.
 * - Read-only safety guarantees.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseShardMigrationRecoveryService,
  DatabaseShardMigrationRecoveryServiceError
} from "./database-shard-migration-recovery-service.js";

const VALID_INPUT = {
  planId: "migration-plan-001",
  userId: "user-001",
  projectId: "project-001",
  actorId: "actor-001"
};

const VALID_HISTORY = {
  planId: VALID_INPUT.planId,
  userId: VALID_INPUT.userId,
  projectId: VALID_INPUT.projectId,
  sourceShardId: "source-shard-001",
  destinationShardId: "destination-shard-001",
  status: "RUNNING"
};

const MATCHING_EVIDENCE = {
  available: true,
  collectionCount: 5,
  recordCount: 120,
  checksum: "sha256-example-001"
};

function createHarness(options = {}) {
  const state = {
    events: [],
    claims: [],
    releases: [],
    sourceCalls: [],
    destinationCalls: [],
    releaseError: null,
    claimError: null,
    eventError: null
  };

  const history = options.history === undefined
    ? { ...VALID_HISTORY }
    : options.history;

  const historyStore = {
    getByPlanId(planId, userId) {
      if (userId !== VALID_INPUT.userId) {
        return null;
      }

      if (planId !== VALID_INPUT.planId) {
        return null;
      }

      return history;
    },

    claimRecoveryAssessment(
      planId,
      userId,
      projectId,
      actorId,
      leaseOptions
    ) {
      if (state.claimError) {
        throw state.claimError;
      }

      const claim = {
        claimId: "claim-001",
        planId,
        userId,
        projectId,
        actorId
      };

      state.claims.push({
        planId,
        userId,
        projectId,
        actorId,
        leaseOptions
      });

      return { claim };
    },

    recordRecoveryEvent(
      planId,
      userId,
      projectId,
      actorId,
      eventType,
      details
    ) {
      if (
        state.eventError &&
        eventType === state.eventError.eventType
      ) {
        throw state.eventError.error;
      }

      state.events.push({
        planId,
        userId,
        projectId,
        actorId,
        eventType,
        details
      });
    },

    releaseRecoveryAssessment(
      planId,
      userId,
      projectId,
      actorId,
      claimId
    ) {
      if (state.releaseError) {
        throw state.releaseError;
      }

      state.releases.push({
        planId,
        userId,
        projectId,
        actorId,
        claimId
      });
    }
  };

  const sourceInspector = {
    async inspectShard(input) {
      state.sourceCalls.push(input);

      if (options.sourceError) {
        throw options.sourceError;
      }

      return options.sourceEvidence === undefined
        ? { ...MATCHING_EVIDENCE }
        : options.sourceEvidence;
    }
  };

  const destinationInspector = {
    async inspectShard(input) {
      state.destinationCalls.push(input);

      if (options.destinationError) {
        throw options.destinationError;
      }

      return options.destinationEvidence === undefined
        ? { ...MATCHING_EVIDENCE }
        : options.destinationEvidence;
    }
  };

  const service = new DatabaseShardMigrationRecoveryService({
    historyStore,
    sourceInspector,
    destinationInspector
  });

  return {
    service,
    historyStore,
    sourceInspector,
    destinationInspector,
    state
  };
}

function assertServiceError(error, code) {
  assert.ok(
    error instanceof DatabaseShardMigrationRecoveryServiceError
  );

  assert.equal(error.code, code);
}

// --------------------------------------------------
// 1. Constructor validation
// --------------------------------------------------

test("recovery service rejects a missing history store", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryService({}),
    error => error.code === "INVALID_HISTORY_STORE"
  );
});

test("recovery service rejects an incompatible history store", () => {
  assert.throws(
    () => new DatabaseShardMigrationRecoveryService({
      historyStore: {}
    }),
    error => error.code === "INVALID_HISTORY_STORE"
  );
});

test("recovery service rejects a missing source inspector", () => {
  const harness = createHarness();

  assert.throws(
    () => new DatabaseShardMigrationRecoveryService({
      historyStore: harness.historyStore,
      destinationInspector: harness.destinationInspector
    }),
    error => error.code === "INVALID_SOURCE_INSPECTOR"
  );
});

test("recovery service rejects a missing destination inspector", () => {
  const harness = createHarness();

  assert.throws(
    () => new DatabaseShardMigrationRecoveryService({
      historyStore: harness.historyStore,
      sourceInspector: harness.sourceInspector
    }),
    error => error.code === "INVALID_DESTINATION_INSPECTOR"
  );
});

// --------------------------------------------------
// 2. Successful assessment
// --------------------------------------------------

test("matching shard evidence produces MATCHED_AT_INSPECTION", async () => {
  const harness = createHarness();

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "MATCHED_AT_INSPECTION"
  );

  assert.equal(result.comparison.matching, true);
  assert.equal(result.source.available, true);
  assert.equal(result.destination.available, true);

  assert.equal(result.assessmentOnly, true);
  assert.equal(result.executorQuiescenceVerified, false);
  assert.equal(result.automaticRecoveryAuthorized, false);
  assert.equal(result.recordsModified, false);
  assert.equal(result.routingChanged, false);

  assert.equal(harness.state.claims.length, 1);
  assert.equal(harness.state.releases.length, 1);
});

test("assessment compares collection counts", async () => {
  const harness = createHarness({
    destinationEvidence: {
      ...MATCHING_EVIDENCE,
      collectionCount: 6
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "DIVERGENT_AT_INSPECTION"
  );

  assert.equal(result.comparison.matching, false);
});

test("assessment compares record counts", async () => {
  const harness = createHarness({
    destinationEvidence: {
      ...MATCHING_EVIDENCE,
      recordCount: 121
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "DIVERGENT_AT_INSPECTION"
  );
});

test("assessment compares checksums", async () => {
  const harness = createHarness({
    destinationEvidence: {
      ...MATCHING_EVIDENCE,
      checksum: "different-checksum"
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "DIVERGENT_AT_INSPECTION"
  );
});

// --------------------------------------------------
// 3. Inspection failures and invalid evidence
// --------------------------------------------------

test("unavailable source inspection produces incomplete assessment", async () => {
  const harness = createHarness({
    sourceEvidence: {
      available: false
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "INSPECTION_INCOMPLETE"
  );

  assert.equal(result.source.available, false);
  assert.equal(result.destination.available, true);
});

test("unavailable destination inspection produces incomplete assessment", async () => {
  const harness = createHarness({
    destinationEvidence: {
      available: false
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "INSPECTION_INCOMPLETE"
  );

  assert.equal(result.destination.available, false);
});

test("source inspector errors are safely converted into unavailable evidence", async () => {
  const harness = createHarness({
    sourceError: Object.assign(
      new Error("Private internal error"),
      { code: "SOURCE_TEMPORARILY_UNAVAILABLE" }
    )
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "INSPECTION_INCOMPLETE"
  );

  assert.equal(result.source.available, false);

  assert.equal(
    result.source.reason,
    "SOURCE_TEMPORARILY_UNAVAILABLE"
  );
});

test("destination inspector errors are safely converted into unavailable evidence", async () => {
  const harness = createHarness({
    destinationError: Object.assign(
      new Error("Private internal error"),
      { code: "DESTINATION_TEMPORARILY_UNAVAILABLE" }
    )
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "INSPECTION_INCOMPLETE"
  );

  assert.equal(result.destination.available, false);

  assert.equal(
    result.destination.reason,
    "DESTINATION_TEMPORARILY_UNAVAILABLE"
  );
});

test("invalid inspection counts produce incomplete assessment", async () => {
  const harness = createHarness({
    sourceEvidence: {
      ...MATCHING_EVIDENCE,
      recordCount: -1
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "INSPECTION_INCOMPLETE"
  );

  assert.equal(result.source.available, false);
  assert.equal(
    result.source.reason,
    "INVALID_INSPECTION_RESULT"
  );
});

test("missing checksum produces incomplete assessment", async () => {
  const harness = createHarness({
    destinationEvidence: {
      available: true,
      collectionCount: 5,
      recordCount: 120
    }
  });

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(
    result.outcome,
    "INSPECTION_INCOMPLETE"
  );

  assert.equal(result.destination.available, false);
});

// --------------------------------------------------
// 4. Audit events and claim management
// --------------------------------------------------

test("successful assessment records all required audit events", async () => {
  const harness = createHarness();

  await harness.service.assess(VALID_INPUT);

  const eventTypes = harness.state.events.map(
    event => event.eventType
  );

  assert.deepEqual(eventTypes, [
    "SOURCE_CHECKED",
    "DESTINATION_CHECKED",
    "ASSESSMENT_COMPLETED"
  ]);
});

test("audit events contain the correct user and project scope", async () => {
  const harness = createHarness();

  await harness.service.assess(VALID_INPUT);

  for (const event of harness.state.events) {
    assert.equal(event.userId, VALID_INPUT.userId);
    assert.equal(event.projectId, VALID_INPUT.projectId);
    assert.equal(event.actorId, VALID_INPUT.actorId);
    assert.equal(event.planId, VALID_INPUT.planId);
  }
});

test("assessment claim is released using the original claim ID", async () => {
  const harness = createHarness();

  await harness.service.assess(VALID_INPUT);

  assert.deepEqual(harness.state.releases[0], {
    planId: VALID_INPUT.planId,
    userId: VALID_INPUT.userId,
    projectId: VALID_INPUT.projectId,
    actorId: VALID_INPUT.actorId,
    claimId: "claim-001"
  });
});

test("lease options are passed to the history store", async () => {
  const harness = createHarness();

  const leaseOptions = {
    leaseDurationMs: 30000
  };

  await harness.service.assess({
    ...VALID_INPUT,
    leaseOptions
  });

  assert.deepEqual(
    harness.state.claims[0].leaseOptions,
    leaseOptions
  );
});

// --------------------------------------------------
// 5. Ownership and eligibility
// --------------------------------------------------

test("missing migration history is rejected", async () => {
  const harness = createHarness({
    history: null
  });

  await assert.rejects(
    harness.service.assess(VALID_INPUT),
    error => {
      assertServiceError(error, "HISTORY_NOT_FOUND");
      return true;
    }
  );

  assert.equal(harness.state.claims.length, 0);
});

test("project mismatch is rejected", async () => {
  const harness = createHarness();

  await assert.rejects(
    harness.service.assess({
      ...VALID_INPUT,
      projectId: "another-project"
    }),
    error => {
      assertServiceError(error, "HISTORY_NOT_FOUND");
      return true;
    }
  );

  assert.equal(harness.state.claims.length, 0);
});

test("ineligible migration status is rejected", async () => {
  const harness = createHarness({
    history: {
      ...VALID_HISTORY,
      status: "COPIED_AND_VERIFIED"
    }
  });

  await assert.rejects(
    harness.service.assess(VALID_INPUT),
    error => {
      assertServiceError(error, "RECOVERY_NOT_ELIGIBLE");
      return true;
    }
  );

  assert.equal(harness.state.claims.length, 0);
});

test("all supported recovery statuses are eligible", async () => {
  const statuses = [
    "RUNNING",
    "FAILED",
    "DESTINATION_COMMITTED_SOURCE_TRANSACTION_UNCERTAIN"
  ];

  for (const status of statuses) {
    const harness = createHarness({
      history: {
        ...VALID_HISTORY,
        status
      }
    });

    const result = await harness.service.assess(VALID_INPUT);

    assert.equal(result.originalStatus, status);
    assert.equal(result.assessmentOnly, true);
  }
});

// --------------------------------------------------
// 6. Error handling
// --------------------------------------------------

test("claim acquisition errors are propagated", async () => {
  const harness = createHarness();

  harness.state.claimError = Object.assign(
    new Error("Claim already active"),
    { code: "RECOVERY_CLAIM_ACTIVE" }
  );

  await assert.rejects(
    harness.service.assess(VALID_INPUT),
    error => error.code === "RECOVERY_CLAIM_ACTIVE"
  );

  assert.equal(harness.state.releases.length, 0);
});

test("audit failure triggers manual intervention event", async () => {
  const harness = createHarness();

  harness.state.eventError = {
    eventType: "SOURCE_CHECKED",
    error: Object.assign(
      new Error("Audit storage unavailable"),
      { code: "AUDIT_STORAGE_FAILED" }
    )
  };

  await assert.rejects(
    harness.service.assess(VALID_INPUT),
    error => error.code === "AUDIT_STORAGE_FAILED"
  );

  assert.equal(harness.state.releases.length, 1);

  assert.ok(
    harness.state.events.some(
      event =>
        event.eventType === "MANUAL_INTERVENTION_REQUIRED"
    )
  );
});

test("claim release failure is reported explicitly", async () => {
  const harness = createHarness();

  harness.state.releaseError = new Error(
    "Database temporarily unavailable"
  );

  await assert.rejects(
    harness.service.assess(VALID_INPUT),
    error => {
      assertServiceError(
        error,
        "RECOVERY_CLAIM_RELEASE_FAILED"
      );

      return true;
    }
  );
});

// --------------------------------------------------
// 7. Inspector input and read-only guarantees
// --------------------------------------------------

test("source inspector receives the correct source shard identity", async () => {
  const harness = createHarness();

  await harness.service.assess(VALID_INPUT);

  assert.equal(harness.state.sourceCalls.length, 1);

  assert.deepEqual(
    harness.state.sourceCalls[0],
    {
      planId: VALID_INPUT.planId,
      userId: VALID_INPUT.userId,
      projectId: VALID_INPUT.projectId,
      shardId: VALID_HISTORY.sourceShardId
    }
  );
});

test("destination inspector receives the correct destination shard identity", async () => {
  const harness = createHarness();

  await harness.service.assess(VALID_INPUT);

  assert.equal(harness.state.destinationCalls.length, 1);

  assert.deepEqual(
    harness.state.destinationCalls[0],
    {
      planId: VALID_INPUT.planId,
      userId: VALID_INPUT.userId,
      projectId: VALID_INPUT.projectId,
      shardId: VALID_HISTORY.destinationShardId
    }
  );
});

test("inspection inputs are immutable", async () => {
  const harness = createHarness();

  await harness.service.assess(VALID_INPUT);

  assert.equal(
    Object.isFrozen(harness.state.sourceCalls[0]),
    true
  );

  assert.equal(
    Object.isFrozen(harness.state.destinationCalls[0]),
    true
  );
});

test("assessment does not modify migration history status", async () => {
  const history = {
    ...VALID_HISTORY
  };

  const harness = createHarness({
    history
  });

  await harness.service.assess(VALID_INPUT);

  assert.equal(history.status, "RUNNING");
});

test("assessment never authorizes replay, copying, deletion or routing changes", async () => {
  const harness = createHarness();

  const result = await harness.service.assess(VALID_INPUT);

  assert.equal(result.assessmentOnly, true);
  assert.equal(result.executorQuiescenceVerified, false);
  assert.equal(result.automaticRecoveryAuthorized, false);
  assert.equal(result.recordsModified, false);
  assert.equal(result.routingChanged, false);

  assert.equal(
    Object.hasOwn(harness.historyStore, "executeMigration"),
    false
  );

  assert.equal(
    Object.hasOwn(harness.historyStore, "copyRecords"),
    false
  );

  assert.equal(
    Object.hasOwn(harness.historyStore, "deleteRecords"),
    false
  );

  assert.equal(
    Object.hasOwn(harness.historyStore, "changeRouting"),
    false
  );
});
