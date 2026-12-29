import test from "node:test";
import assert from "node:assert/strict";
import {
  measurePlatformCommittedWriteRpo,
  PLATFORM_RECOVERY_TARGETS
} from "./recovery-slo.js";
import { measureRecoverySlo } from "./recovery-slo.js";

test("measures backup-age proxy and elapsed restore-to-health time without overclaiming", () => {
  const result = measureRecoverySlo({
    backupCreatedAt: "2026-12-28T10:00:00.000Z",
    drillStartedAt: "2026-12-28T10:10:00.000Z",
    serviceHealthyAt: "2026-12-28T10:40:00.000Z"
  });
  assert.equal(result.backupAgeMinutes, 10);
  assert.equal(result.recoveryTimeMinutes, 30);
  assert.equal(result.backupFreshnessTargetMet, true);
  assert.equal(result.recoveryTimeTargetMet, true);
  assert.equal(result.rpoMeasurementKind, "backup_age_proxy_not_committed_write_loss");
  assert.equal(result.trueCommittedWriteRpoMeasured, false);
  assert.equal(result.productionRtoProven, false);
});

test("fails backup freshness and recovery thresholds independently", () => {
  const result = measureRecoverySlo({
    backupCreatedAt: "2026-12-28T08:00:00.000Z",
    drillStartedAt: "2026-12-28T08:30:00.000Z",
    serviceHealthyAt: "2026-12-28T10:00:00.000Z"
  });
  assert.equal(result.backupFreshnessTargetMet, false);
  assert.equal(result.recoveryTimeTargetMet, false);
});

test("rejects invalid and impossible recovery timestamps", () => {
  assert.throws(() => measureRecoverySlo({
    backupCreatedAt: "bad", drillStartedAt: "2026-12-28",
    serviceHealthyAt: "2026-12-28"
  }), /valid timestamp/);
  assert.throws(() => measureRecoverySlo({
    backupCreatedAt: "2026-12-29", drillStartedAt: "2026-12-28",
    serviceHealthyAt: "2026-12-30"
  }), /later than drill start/);
  assert.throws(() => measureRecoverySlo({
    backupCreatedAt: "2026-12-27", drillStartedAt: "2026-12-28",
    serviceHealthyAt: "2026-12-27"
  }), /earlier than drill start/);
});

function makeWatermarks({ changedTarget = null } = {}) {
  const backupTargets = {};
  const liveTargets = {};
  for (const targetId of PLATFORM_RECOVERY_TARGETS) {
    backupTargets[targetId] = {
      sequence: 10,
      committedAt: "2026-12-29T00:00:00.000Z",
      backupCreatedAt: "2026-12-29T00:05:00.000Z",
      historyVersion: 1,
      historyCompleteFromSequence: 0
    };
    liveTargets[targetId] = {
      sequence: 10,
      committedAt: "2026-12-29T00:00:00.000Z",
      historyVersion: 1,
      historyCompleteFromSequence: 0,
      eventCount: 0,
      firstUnbackedWrite: { complete: true, firstWrite: null }
    };
  }
  if (changedTarget) {
    liveTargets[changedTarget] = {
      sequence: 13,
      committedAt: "2026-12-29T00:12:00.000Z",
      historyVersion: 1,
      historyCompleteFromSequence: 0,
      eventCount: 3,
      firstUnbackedWrite: {
        complete: true,
        firstWrite: {
          sequence: 11,
          transactionId: "first-after-snapshot",
          committedAt: "2026-12-29T00:06:00.000Z"
        }
      }
    };
  }
  return { backupTargets, liveTargets };
}

test("uses the first unbacked event record time as a conservative RPO upper bound", () => {
  const { backupTargets, liveTargets } = makeWatermarks({ changedTarget: "file-metadata" });
  const result = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z",
    measuredAt: "2026-12-29T00:13:00.000Z"
  });
  assert.equal(result.trueCommittedWriteRpoMeasured, false);
  assert.equal(result.measurementKind, "conservative_first_unbacked_write_record_time_upper_bound");
  assert.equal(result.worstTargetId, "file-metadata");
  assert.equal(result.worstCaseRpoMinutes, 7);
  assert.equal(result.rpoTargetStatus, "met");
  assert.equal(result.targets.find(item => item.targetId === "file-metadata").firstUnbackedSequence, 11);
});

test("reports zero exact RPO when every backup sequence matches its live store", () => {
  const { backupTargets, liveTargets } = makeWatermarks();
  const result = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z",
    measuredAt: "2026-12-29T00:13:00.000Z"
  });
  assert.equal(result.trueCommittedWriteRpoMeasured, true);
  assert.equal(result.worstCaseRpoMinutes, 0);
  assert.equal(result.rpoTargetStatus, "met");
});

test("falls back to a conservative bound when write history is incomplete", () => {
  const { backupTargets, liveTargets } = makeWatermarks({ changedTarget: "file-metadata" });
  backupTargets["file-metadata"].historyVersion = 0;
  backupTargets["file-metadata"].historyCompleteFromSequence = null;
  const result = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z",
    measuredAt: "2026-12-29T00:23:00.000Z"
  });
  assert.equal(result.trueCommittedWriteRpoMeasured, false);
  assert.equal(result.measurementKind, "conservative_backup_age_upper_bound_due_to_incomplete_history");
  assert.equal(result.worstCaseRpoMinutes, 18);
  assert.equal(result.rpoTargetStatus, "not_proven");
});

test("fails closed for missing stores, regressed sequences, and impossible event timestamps", () => {
  const { backupTargets, liveTargets } = makeWatermarks();
  assert.throws(() => measurePlatformCommittedWriteRpo({
    backupTargets: { core: backupTargets.core },
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z"
  }), /backup users/);

  liveTargets.core = {
    sequence: 0, committedAt: null, historyVersion: 1,
    historyCompleteFromSequence: 0, eventCount: 0, firstUnbackedWrite: null
  };
  backupTargets.core = {
    sequence: 1, committedAt: "2026-12-29T00:00:00.000Z",
    historyVersion: 1, historyCompleteFromSequence: 0
  };
  assert.throws(() => measurePlatformCommittedWriteRpo({
    backupTargets, liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z"
  }), /ahead of live source/);

  const data = makeWatermarks({ changedTarget: "file-metadata" });
  data.liveTargets["file-metadata"].firstUnbackedWrite.firstWrite.committedAt = "2026-12-29T00:14:00.000Z";
  assert.throws(() => measurePlatformCommittedWriteRpo({
    ...data,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z",
    measuredAt: "2026-12-29T00:13:00.000Z"
  }), /newer than the measurement/);
});

test("supports dynamically registered migration and shard databases", () => {
  const targetIds = [...PLATFORM_RECOVERY_TARGETS, "migration-history", "migration-execution", "shard-1"];
  const backupTargets = {};
  const liveTargets = {};
  for (const targetId of targetIds) {
    backupTargets[targetId] = {
      sequence: 4, committedAt: "2026-12-29T00:00:00.000Z",
      backupCreatedAt: "2026-12-29T00:01:00.000Z",
      historyVersion: 1, historyCompleteFromSequence: 0
    };
    liveTargets[targetId] = {
      sequence: 4, committedAt: "2026-12-29T00:00:00.000Z",
      historyVersion: 1, historyCompleteFromSequence: 0,
      eventCount: 0,
      firstUnbackedWrite: { complete: true, firstWrite: null }
    };
  }
  const result = measurePlatformCommittedWriteRpo({
    backupTargets, liveTargets,
    backupSetCreatedAt: "2026-12-29T00:01:00.000Z",
    measuredAt: "2026-12-29T00:02:00.000Z",
    requiredTargets: targetIds
  });
  assert.equal(result.targetCount, targetIds.length);
  assert.equal(result.trueCommittedWriteRpoMeasured, true);
  assert.equal(result.rpoTargetMet, true);
});


test("selects the true worst target before rounding sub-minute RPO values", () => {
  const backupTargets = {
    core: {
      sequence: 0, committedAt: null, backupCreatedAt: "2026-12-29T00:00:00.000Z",
      historyVersion: 1, historyCompleteFromSequence: 0
    },
    "file-metadata": {
      sequence: 0, committedAt: null, backupCreatedAt: "2026-12-29T00:00:00.000Z",
      historyVersion: 1, historyCompleteFromSequence: 0
    }
  };
  const liveTargets = {
    core: {
      sequence: 0, committedAt: null, historyVersion: 1,
      historyCompleteFromSequence: 0, eventCount: 0,
      firstUnbackedWrite: { complete: true, firstWrite: null }
    },
    "file-metadata": {
      sequence: 1, committedAt: "2026-12-29T00:00:00.019Z",
      historyVersion: 1, historyCompleteFromSequence: 0, eventCount: 1,
      firstUnbackedWrite: {
        complete: true,
        firstWrite: {
          sequence: 1, transactionId: "metadata-write-1",
          committedAt: "2026-12-29T00:00:00.019Z"
        }
      }
    }
  };
  const result = measurePlatformCommittedWriteRpo({
    backupTargets, liveTargets,
    backupSetCreatedAt: "2026-12-29T00:00:00.000Z",
    measuredAt: "2026-12-29T00:00:00.020Z",
    requiredTargets: ["core", "file-metadata"]
  });
  assert.equal(result.targets[0].rpoMinutes, 0);
  assert.equal(result.targets[1].rpoMinutes, 0);
  assert.equal(result.worstTargetId, "file-metadata");
  assert.equal(result.sumOfPerStoreSequenceGaps, 1);
});

test("uses a conservative bound when durable event rows have a gap", () => {
  const { backupTargets, liveTargets } = makeWatermarks({ changedTarget: "file-metadata" });
  liveTargets["file-metadata"].eventCount = 2;
  const result = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z",
    measuredAt: "2026-12-29T00:23:00.000Z"
  });
  assert.equal(result.trueCommittedWriteRpoMeasured, false);
  assert.equal(result.rpoTargetStatus, "not_proven");
  assert.equal(result.targets.find(item => item.targetId === "file-metadata").measurementKind, "conservative_backup_age_upper_bound");
});
