/*
 * BALABASE RECOVERY SLO MEASUREMENT
 * Measures recovery-time objectives and per-store committed-write RPO.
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


export const PLATFORM_RECOVERY_TARGETS = Object.freeze([
  "core",
  "users",
  "sessions",
  "projects",
  "file-metadata",
  "migration-audit"
]);

function parseWatermarkTimestamp(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new TypeError(label + " must be a valid timestamp.");
  }
  return Date.parse(value);
}

function validateWatermark(value, label) {
  if (!value || typeof value !== "object" ||
      !Number.isSafeInteger(value.sequence) || value.sequence < 0) {
    throw new TypeError(label + " must contain a non-negative safe sequence.");
  }
  if (value.sequence === 0) {
    if (value.committedAt !== null && value.committedAt !== undefined) {
      throw new TypeError(label + " sequence zero cannot have a commit timestamp.");
    }
  } else {
    parseWatermarkTimestamp(value.committedAt, label + ".committedAt");
  }
  const legacyBackupWithoutHistory =
    label.startsWith("backup ") &&
    value.historyVersion === 0 &&
    value.historyCompleteFromSequence === null;
  if (!legacyBackupWithoutHistory &&
      (value.historyVersion !== 1 ||
       !Number.isSafeInteger(value.historyCompleteFromSequence) ||
       value.historyCompleteFromSequence < 0 ||
       value.historyCompleteFromSequence > value.sequence)) {
    throw new TypeError(label + " does not contain valid committed-write history metadata.");
  }
  return value;
}

/**
 * Measures the oldest committed write not represented by each database
 * snapshot. Exact measurement requires contiguous durable write-event history.
 * If that evidence is incomplete, the function reports a conservative
 * snapshot-age upper bound and explicitly refuses to claim exact RPO.
 */
export function measurePlatformCommittedWriteRpo({
  backupTargets,
  liveTargets,
  backupSetCreatedAt,
  measuredAt = new Date().toISOString(),
  targetMinutes = 15,
  requiredTargets = PLATFORM_RECOVERY_TARGETS
} = {}) {
  if (!backupTargets || typeof backupTargets !== "object" ||
      !liveTargets || typeof liveTargets !== "object") {
    throw new TypeError("Backup and live platform watermark maps are required.");
  }
  if (!Number.isFinite(targetMinutes) || targetMinutes <= 0) {
    throw new RangeError("The RPO target must be a positive finite number.");
  }
  if (!Array.isArray(requiredTargets) || requiredTargets.length === 0 ||
      new Set(requiredTargets).size !== requiredTargets.length ||
      requiredTargets.some(id =>
        typeof id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(id)
      )) {
    throw new TypeError("A non-empty unique list of platform recovery targets is required.");
  }

  const backupSetAt = parseWatermarkTimestamp(backupSetCreatedAt, "backupSetCreatedAt");
  const measuredAtMs = parseWatermarkTimestamp(measuredAt, "measuredAt");
  if (backupSetAt > measuredAtMs) {
    throw new RangeError("The backup set cannot be newer than the measurement.");
  }

  const targets = [];
  const targetRpoMilliseconds = [];
  for (const targetId of requiredTargets) {
    const backup = validateWatermark(backupTargets[targetId], "backup " + targetId);
    const live = validateWatermark(liveTargets[targetId], "live " + targetId);
    if (backup.sequence > live.sequence) {
      throw new RangeError("Backup watermark is ahead of live source for " + targetId + ".");
    }
    const historyMetadataCompatible =
      backup.historyVersion === 1 &&
      live.historyVersion === 1 &&
      Number.isSafeInteger(backup.historyCompleteFromSequence) &&
      Number.isSafeInteger(live.historyCompleteFromSequence) &&
      backup.historyCompleteFromSequence === live.historyCompleteFromSequence &&
      backup.sequence >= backup.historyCompleteFromSequence;


    const backupCreatedAt = backup.backupCreatedAt
      ? parseWatermarkTimestamp(backup.backupCreatedAt, "backup " + targetId + ".backupCreatedAt")
      : backupSetAt;
    if (backupCreatedAt > backupSetAt) {
      throw new RangeError("A target backup cannot be newer than its backup set for " + targetId + ".");
    }

    const backupCommitAt = backup.sequence > 0
      ? parseWatermarkTimestamp(backup.committedAt, "backup " + targetId + ".committedAt")
      : null;
    if (backupCommitAt !== null && backupCommitAt > backupCreatedAt) {
      throw new RangeError("Backup watermark commit is newer than its database snapshot for " + targetId + ".");
    }

    const liveCommitAt = live.sequence > 0
      ? parseWatermarkTimestamp(live.committedAt, "live " + targetId + ".committedAt")
      : null;
    if (liveCommitAt !== null && liveCommitAt > measuredAtMs) {
      throw new RangeError("Live committed-write timestamp is newer than the measurement for " + targetId + ".");
    }

    const lostCommittedWrites = live.sequence - backup.sequence;
    const expectedEvents = lostCommittedWrites;
    const firstUnbackedHistory = live.firstUnbackedWrite ?? null;
    const firstUnbackedWrite = firstUnbackedHistory?.firstWrite ?? null;
    let exact = lostCommittedWrites === 0;
    let rpoMilliseconds = 0;
    let rpoMinutes = 0;
    let targetMeasurementKind = "no_unbacked_committed_writes";

    if (expectedEvents > 0) {
      const eventHistoryComplete =
        historyMetadataCompatible &&
        Number(live.eventCount) === expectedEvents &&
        firstUnbackedHistory?.complete === true &&
        firstUnbackedWrite &&
        firstUnbackedWrite.sequence === backup.sequence + 1 &&
        typeof firstUnbackedWrite.transactionId === "string" &&
        firstUnbackedWrite.transactionId.trim();

      if (eventHistoryComplete) {
        const firstAt = parseWatermarkTimestamp(
          firstUnbackedWrite.committedAt,
          "live " + targetId + ".firstUnbackedWrite.committedAt"
        );
        if (firstAt > measuredAtMs) {
          throw new RangeError("The first unbacked committed-write timestamp is newer than the measurement for " + targetId + ".");
        }
        if (firstAt < backupCreatedAt) {
          throw new RangeError("The first unbacked committed-write timestamp predates the database snapshot for " + targetId + ".");
        }
        rpoMilliseconds = measuredAtMs - firstAt;
        rpoMinutes = Number((rpoMilliseconds / 60000).toFixed(3));
        // SQLite records this event inside the transaction before COMMIT.
        // It proves event order, but its timestamp precedes the physical commit;
        // elapsed time from it is therefore a conservative upper bound, not
        // an exact commit-time RPO measurement.
        exact = false;
        targetMeasurementKind = "conservative_first_unbacked_write_record_time_upper_bound";
      } else {
        rpoMilliseconds = measuredAtMs - backupCreatedAt;
        rpoMinutes = Number((rpoMilliseconds / 60000).toFixed(3));
        targetMeasurementKind = "conservative_backup_age_upper_bound";
      }
    } else if (firstUnbackedWrite !== null || Number(live.eventCount) !== 0) {
      throw new Error("Unexpected unbacked commit event for " + targetId + ".");
    }

    targetRpoMilliseconds.push(rpoMilliseconds);
    targets.push(Object.freeze({
      targetId,
      backupSequence: backup.sequence,
      liveSequence: live.sequence,
      lostCommittedWrites,
      firstUnbackedSequence: firstUnbackedWrite?.sequence ?? null,
      firstUnbackedWriteRecordedAt: firstUnbackedWrite?.committedAt ?? null,
      backupCreatedAt: new Date(backupCreatedAt).toISOString(),
      exact,
      measurementKind: targetMeasurementKind,
      rpoMinutes
    }));
  }

  // Select the true maximum before display rounding. Sub-millisecond or
  // short-lived differences can both display as 0.000 minutes; comparing
  // rounded values would incorrectly leave the first registered target as
  // the "worst" target even when a later target has unbacked writes.
  const worstIndex = targetRpoMilliseconds.reduce(
    (current, value, index) =>
      value > targetRpoMilliseconds[current] ? index : current,
    0
  );
  const worst = targets[worstIndex];
  const sumOfPerStoreSequenceGaps = targets.reduce((sum, item) =>
    sum + item.lostCommittedWrites, 0
  );

  const allExact = targets.every(item => item.exact);
  const targetMet = worst.rpoMinutes <= targetMinutes;
  return Object.freeze({
    measured: true,
    committedWriteRpoMeasured: allExact,
    trueCommittedWriteRpoMeasured: allExact,
    writeHistoryVerified: targets.every(item =>
      item.measurementKind !== "conservative_backup_age_upper_bound"
    ),
    measurementKind: allExact
      ? "no_unbacked_committed_writes"
      : targets.some(item => item.measurementKind === "conservative_first_unbacked_write_record_time_upper_bound")
        ? "conservative_first_unbacked_write_record_time_upper_bound"
        : "conservative_backup_age_upper_bound_due_to_incomplete_history",
    consistency: "per_database_snapshots_no_global_atomic_transaction",
    globalSequenceAvailable: false,
    measuredAt: new Date(measuredAtMs).toISOString(),
    targetMinutes,
    targetCount: targets.length,
    sumOfPerStoreSequenceGaps,
    worstTargetId: worst.targetId,
    worstCaseRpoMinutes: worst.rpoMinutes,
    rpoTargetMet: targetMet,
    rpoTargetStatus: targetMet ? "met" : allExact ? "breached" : "not_proven",
    targets: Object.freeze(targets)
  });
}
