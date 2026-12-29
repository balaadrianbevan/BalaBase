import test from "node:test";
import assert from "node:assert/strict";
import { measurePlatformCommittedWriteRpo, PLATFORM_RECOVERY_TARGETS } from "./recovery-slo.js";
import { measureRecoverySlo } from "./recovery-slo.js";

test("measures backup-age proxy and elapsed restore-to-health time", () => {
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

test("rejects invalid and impossible timestamps", () => {
  assert.throws(() => measureRecoverySlo({ backupCreatedAt: "bad", drillStartedAt: "2026-12-28", serviceHealthyAt: "2026-12-28" }), /valid timestamp/);
  assert.throws(() => measureRecoverySlo({ backupCreatedAt: "2026-12-29", drillStartedAt: "2026-12-28", serviceHealthyAt: "2026-12-30" }), /later than drill start/);
  assert.throws(() => measureRecoverySlo({ backupCreatedAt: "2026-12-27", drillStartedAt: "2026-12-28", serviceHealthyAt: "2026-12-27" }), /earlier than drill start/);
});


test("measures platform-wide committed-write RPO across all seven stores", () => {
  const backupTargets = {};
  const liveTargets = {};
  for (const targetId of PLATFORM_RECOVERY_TARGETS) {
    backupTargets[targetId] = { sequence: 10, committedAt: "2026-12-29T00:00:00.000Z" };
    liveTargets[targetId] = { sequence: 10, committedAt: "2026-12-29T00:00:00.000Z" };
  }
  liveTargets["file-quotas"] = {
    sequence: 13,
    committedAt: "2026-12-29T00:12:00.000Z"
  };
  const result = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:05:00.000Z",
    measuredAt: "2026-12-29T00:13:00.000Z"
  });
  assert.equal(result.measured, true);
  assert.equal(result.targetCount, 7);
  assert.equal(result.sumOfPerStoreSequenceGaps, 3);
  assert.equal(result.worstTargetId, "file-quotas");
  assert.equal(result.worstCaseRpoMinutes, 8);
  assert.equal(result.trueCommittedWriteRpoMeasured, false);
  assert.equal(
    result.measurementKind,
    "conservative_per_database_backup_age_upper_bound"
  );
  assert.equal(result.rpoTargetMet, true);
});

test("fails closed for missing stores, regressed sequences, and invalid timestamps", () => {
  const backupTargets = {};
  const liveTargets = {};
  for (const targetId of PLATFORM_RECOVERY_TARGETS) {
    backupTargets[targetId] = { sequence: 0, committedAt: null };
    liveTargets[targetId] = { sequence: 0, committedAt: null };
  }
  assert.throws(() => measurePlatformCommittedWriteRpo({
    backupTargets: { core: backupTargets.core },
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:00:00.000Z"
  }), /backup users/);
  liveTargets.core = { sequence: 0, committedAt: null };
  backupTargets.core = { sequence: 1, committedAt: "2026-12-29T00:00:00.000Z" };
  assert.throws(() => measurePlatformCommittedWriteRpo({
    backupTargets, liveTargets,
    backupSetCreatedAt: "2026-12-29T00:00:00.000Z"
  }), /ahead of live source/);
});


test("supports dynamically registered migration and shard databases", () => {
  const targetIds = [...PLATFORM_RECOVERY_TARGETS, "migration-history", "migration-execution", "shard-1"];
  const backupTargets = {};
  const liveTargets = {};
  for (const targetId of targetIds) {
    backupTargets[targetId] = { sequence: 4, committedAt: "2026-12-29T00:00:00.000Z" };
    liveTargets[targetId] = { sequence: 4, committedAt: "2026-12-29T00:00:00.000Z" };
  }
  const result = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:01:00.000Z",
    measuredAt: "2026-12-29T00:02:00.000Z",
    requiredTargets: targetIds
  });
  assert.equal(result.targetCount, targetIds.length);
  assert.equal(result.sumOfPerStoreSequenceGaps, 0);
  assert.equal(result.rpoTargetMet, true);
});


test("uses each database snapshot time when the backup watermark is zero", () => {
  const backupTargets = {};
  const liveTargets = {};
  for (const targetId of PLATFORM_RECOVERY_TARGETS) {
    backupTargets[targetId] = {
      sequence: 0,
      committedAt: null,
      backupCreatedAt: "2026-12-29T00:00:00.000Z"
    };
    liveTargets[targetId] = {
      sequence: 1,
      committedAt: "2026-12-29T00:12:00.000Z"
    };
  }
  const measured = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:10:00.000Z",
    measuredAt: "2026-12-29T00:13:00.000Z"
  });
  assert.equal(measured.worstCaseRpoMinutes, 12);
  assert.equal(measured.rpoTargetMet, true);

  liveTargets["file-quotas"] = {
    sequence: 2,
    committedAt: "2026-12-29T00:21:00.000Z"
  };
  const breached = measurePlatformCommittedWriteRpo({
    backupTargets,
    liveTargets,
    backupSetCreatedAt: "2026-12-29T00:10:00.000Z",
    measuredAt: "2026-12-29T00:22:00.000Z"
  });
  assert.equal(breached.rpoTargetMet, false);
  assert.equal(breached.worstTargetId, "file-quotas");
});
