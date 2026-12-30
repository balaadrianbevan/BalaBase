/*
 * BALABASE RECOVERY SLO MEASUREMENT
 * Separates backup-age proxy from committed-write loss measurement.
 * FOR THE GLORY OF YAHUAH
 */
function validateWatermark(value, label) {
  if (!value || !Number.isSafeInteger(value.sequence) || value.sequence < 0) {
    throw new TypeError(label + " must contain a non-negative safe integer sequence.");
  }
  if (value.committedAt !== null && value.committedAt !== undefined &&
      !Number.isFinite(Date.parse(value.committedAt))) {
    throw new TypeError(label + ".committedAt must be a valid timestamp or null.");
  }
  return value;
}

export function measureCommittedWriteRpo({
  sourceWatermark,
  restoredWatermark,
  rpoTargetMinutes = 15
} = {}) {
  const source = validateWatermark(sourceWatermark, "sourceWatermark");
  const restored = validateWatermark(restoredWatermark, "restoredWatermark");
  if (!Number.isFinite(rpoTargetMinutes) || rpoTargetMinutes <= 0) {
    throw new TypeError("rpoTargetMinutes must be a positive number.");
  }
  if (restored.sequence > source.sequence) {
    throw new RangeError("Restored watermark cannot exceed the failure-boundary source watermark.");
  }

  const lostCommittedWrites = source.sequence - restored.sequence;
  let rpoMinutes = null;
  let trueCommittedWriteRpoMeasured = false;
  if (lostCommittedWrites === 0) {
    rpoMinutes = 0;
    trueCommittedWriteRpoMeasured = true;
  } else if (source.committedAt && restored.committedAt) {
    const sourceAt = Date.parse(source.committedAt);
    const restoredAt = Date.parse(restored.committedAt);
    if (restoredAt <= sourceAt) {
      rpoMinutes = Number(((sourceAt - restoredAt) / 60000).toFixed(3));
      trueCommittedWriteRpoMeasured = true;
    }
  }

  return Object.freeze({
    sourceSequence: source.sequence,
    restoredSequence: restored.sequence,
    lostCommittedWrites,
    rpoMinutes,
    rpoTargetMinutes,
    rpoTargetMet: rpoMinutes !== null && rpoMinutes <= rpoTargetMinutes,
    trueCommittedWriteRpoMeasured,
    measurementKind: "committed_write_watermark_sequence_and_timestamp"
  });
}

export function measureRecoverySlo({
  backupCreatedAt,
  drillStartedAt,
  serviceHealthyAt,
  rpoTargetMinutes = 15,
  rtoTargetMinutes = 60
}) {
  const backupAt = Date.parse(backupCreatedAt);
  const startedAt = Date.parse(drillStartedAt);
  const healthyAt = Date.parse(serviceHealthyAt);
  for (const [name, value] of [["backupCreatedAt", backupAt], ["drillStartedAt", startedAt], ["serviceHealthyAt", healthyAt]]) {
    if (!Number.isFinite(value)) throw new TypeError(name + " must be a valid timestamp.");
  }
  for (const [name, value] of [["rpoTargetMinutes", rpoTargetMinutes], ["rtoTargetMinutes", rtoTargetMinutes]]) {
    if (!Number.isFinite(value) || value <= 0) throw new TypeError(name + " must be a positive number.");
  }
  if (backupAt > startedAt) throw new RangeError("Backup timestamp cannot be later than drill start.");
  if (healthyAt < startedAt) throw new RangeError("Service health timestamp cannot be earlier than drill start.");
  const backupAgeMinutes = Number(((startedAt - backupAt) / 60000).toFixed(3));
  const recoveryTimeMinutes = Number(((healthyAt - startedAt) / 60000).toFixed(3));
  return Object.freeze({
    backupAgeMinutes,
    recoveryTimeMinutes,
    rpoTargetMinutes,
    rtoTargetMinutes,
    backupFreshnessTargetMet: backupAgeMinutes <= rpoTargetMinutes,
    recoveryTimeTargetMet: recoveryTimeMinutes <= rtoTargetMinutes,
    rpoMeasurementKind: "backup_age_proxy_not_committed_write_loss",
    trueCommittedWriteRpoMeasured: false,
    productionRtoProven: false
  });
}
