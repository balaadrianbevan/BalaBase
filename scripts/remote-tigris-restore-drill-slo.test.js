import test from "node:test";
import assert from "node:assert/strict";
import { measureRecoverySlo } from "../src/storage/recovery-slo.js";

test("recovery SLO contract is explicitly honest about RPO and RTO limits", () => {
  const measured = measureRecoverySlo({
    backupCreatedAt: "2026-12-28T09:45:00.000Z",
    drillStartedAt: "2026-12-28T10:00:00.000Z",
    serviceHealthyAt: "2026-12-28T10:02:00.000Z",
    rpoTargetMinutes: 15,
    rtoTargetMinutes: 60
  });
  assert.equal(measured.backupAgeMinutes, 15);
  assert.equal(measured.recoveryTimeMinutes, 2);
  assert.equal(measured.backupFreshnessTargetMet, true);
  assert.equal(measured.recoveryTimeTargetMet, true);
  assert.equal(measured.trueCommittedWriteRpoMeasured, false);
  assert.equal(measured.productionRtoProven, false);
});
