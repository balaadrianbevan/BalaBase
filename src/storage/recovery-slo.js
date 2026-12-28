/*
 * BALABASE RECOVERY SLO MEASUREMENT
 * Separates backup-age RPO proxy from a true committed-write RPO.
 * FOR THE GLORY OF YAHUAH
 */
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
