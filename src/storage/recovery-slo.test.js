import test from "node:test";
import assert from "node:assert/strict";
import { measureCommittedWriteRpo } from "./recovery-slo.js";

test("measures committed writes lost and timestamp RPO from source and restored watermarks", () => {
  const result = measureCommittedWriteRpo({
    sourceWatermark: { sequence: 12, lastTransactionId: "tx-12", committedAt: "2026-12-30T12:15:00.000Z" },
    restoredWatermark: { sequence: 10, lastTransactionId: "tx-10", committedAt: "2026-12-30T12:05:00.000Z" }
  });
  assert.equal(result.lostCommittedWrites, 2);
  assert.equal(result.rpoMinutes, 10);
  assert.equal(result.rpoTargetMet, true);
  assert.equal(result.trueCommittedWriteRpoMeasured, true);
});

test("reports a failed RPO target independently of lost write count", () => {
  const result = measureCommittedWriteRpo({
    sourceWatermark: { sequence: 20, committedAt: "2026-12-30T12:30:00.000Z" },
    restoredWatermark: { sequence: 15, committedAt: "2026-12-30T12:00:00.000Z" }
  });
  assert.equal(result.lostCommittedWrites, 5);
  assert.equal(result.rpoMinutes, 30);
  assert.equal(result.rpoTargetMet, false);
});

test("reports zero RPO when all committed writes are present", () => {
  const watermark = { sequence: 8, committedAt: "2026-12-30T12:30:00.000Z" };
  const result = measureCommittedWriteRpo({ sourceWatermark: watermark, restoredWatermark: watermark });
  assert.equal(result.lostCommittedWrites, 0);
  assert.equal(result.rpoMinutes, 0);
  assert.equal(result.rpoTargetMet, true);
});

test("does not claim a time-based RPO without both commit timestamps", () => {
  const result = measureCommittedWriteRpo({
    sourceWatermark: { sequence: 3, committedAt: "2026-12-30T12:30:00.000Z" },
    restoredWatermark: { sequence: 0, committedAt: null }
  });
  assert.equal(result.lostCommittedWrites, 3);
  assert.equal(result.rpoMinutes, null);
  assert.equal(result.rpoTargetMet, false);
  assert.equal(result.trueCommittedWriteRpoMeasured, false);
});

test("rejects invalid or impossible watermark comparisons", () => {
  assert.throws(() => measureCommittedWriteRpo({ sourceWatermark: { sequence: -1 }, restoredWatermark: { sequence: 0 } }), /non-negative/);
  assert.throws(() => measureCommittedWriteRpo({ sourceWatermark: { sequence: 1 }, restoredWatermark: { sequence: 2 } }), /cannot exceed/);
  assert.throws(() => measureCommittedWriteRpo({ sourceWatermark: { sequence: 1 }, restoredWatermark: { sequence: 0 }, rpoTargetMinutes: 0 }), /positive/);
});
