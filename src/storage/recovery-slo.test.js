import test from "node:test";
import assert from "node:assert/strict";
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
