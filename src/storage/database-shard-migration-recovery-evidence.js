
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY EVIDENCE
 * Module: Read-only Recovery Evidence Classification
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * This module classifies evidence only.
 * It does not execute, retry, delete, or reroute migrations.
 */

export class DatabaseShardMigrationRecoveryEvidenceError
  extends Error {
  constructor(message, code = "INVALID_RECOVERY_EVIDENCE") {
    super(message);
    this.name = "DatabaseShardMigrationRecoveryEvidenceError";
    this.code = code;
  }
}

const VALID_OUTCOMES = new Set([
  "VERIFIED_COPY",
  "SOURCE_ONLY",
  "INCONSISTENT",
  "UNKNOWN"
]);

function validChecksum(value) {
  return typeof value === "string" &&
    /^[a-f0-9]{64}$/i.test(value);
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function snapshotIsComplete(snapshot) {
  return Boolean(
    snapshot &&
    snapshot.available === true &&
    snapshot.complete === true &&
    validCount(snapshot.collectionCount) &&
    validCount(snapshot.recordCount) &&
    validCount(snapshot.orphanRecordCount) &&
    validChecksum(snapshot.checksum)
  );
}

function safeResult(outcome, reason, source, destination) {
  if (!VALID_OUTCOMES.has(outcome)) {
    throw new DatabaseShardMigrationRecoveryEvidenceError(
      "Invalid evidence classification.",
      "INVALID_OUTCOME"
    );
  }

  return {
    outcome,
    reason,
    source,
    destination,

    assessmentOnly: true,
    executorQuiescenceVerified: false,
    routingStateVerified: false,
    statusTransitionAllowed: false,
    automaticRecoveryAuthorized: false,

    retryAuthorized: false,
    deletionAuthorized: false,
    routingChangeAuthorized: false,
    recordsModified: false,
    routingChanged: false
  };
}

export function classifyMigrationEvidence(input = {}) {
  const history = input.history;
  const inspection = input.inspection;

  if (!history || !inspection) {
    throw new DatabaseShardMigrationRecoveryEvidenceError(
      "History and inspection evidence are required."
    );
  }

  const source = inspection.source;
  const destination = inspection.destination;

  if (!source || !destination) {
    return safeResult(
      "UNKNOWN",
      "Source or destination inspection is missing.",
      source ?? null,
      destination ?? null
    );
  }

  const expectedChecksum = history.checksum;

  if (!validChecksum(expectedChecksum)) {
    return safeResult(
      "UNKNOWN",
      "Migration history does not contain a valid checksum.",
      source,
      destination
    );
  }

  if (
    !validCount(history.collectionCount) ||
    !validCount(history.recordCount)
  ) {
    return safeResult(
      "UNKNOWN",
      "Migration history counts are incomplete.",
      source,
      destination
    );
  }

  if (
    source.available !== true &&
    destination.available !== true
  ) {
    return safeResult(
      "UNKNOWN",
      "Neither shard is available for inspection.",
      source,
      destination
    );
  }

  if (
    source.available === true &&
    !snapshotIsComplete(source)
  ) {
    return safeResult(
      "UNKNOWN",
      "Source inspection is incomplete or invalid.",
      source,
      destination
    );
  }

  if (
    destination.available === true &&
    !snapshotIsComplete(destination)
  ) {
    return safeResult(
      "UNKNOWN",
      "Destination inspection is incomplete or invalid.",
      source,
      destination
    );
  }

  if (
    (source.orphanRecordCount ?? 0) > 0 ||
    (destination.orphanRecordCount ?? 0) > 0
  ) {
    return safeResult(
      "INCONSISTENT",
      "Orphan records were detected.",
      source,
      destination
    );
  }

  const sourceMatches =
    source.available === true &&
    source.checksum === expectedChecksum &&
    source.collectionCount === history.collectionCount &&
    source.recordCount === history.recordCount;

  const destinationMatches =
    destination.available === true &&
    destination.checksum === expectedChecksum &&
    destination.collectionCount === history.collectionCount &&
    destination.recordCount === history.recordCount;

  if (
    source.available === true &&
    destination.available === true
  ) {
    if (sourceMatches && destinationMatches) {
      return safeResult(
        "VERIFIED_COPY",
        "Both inspected snapshots match the recorded migration evidence.",
        source,
        destination
      );
    }

    if (!sourceMatches || !destinationMatches) {
      return safeResult(
        "INCONSISTENT",
        "One or both shard snapshots differ from migration history.",
        source,
        destination
      );
    }
  }

  if (
    sourceMatches &&
    destination.available === false
  ) {
    return safeResult(
      "SOURCE_ONLY",
      "Source matches migration history; destination is unavailable.",
      source,
      destination
    );
  }

  return safeResult(
    "UNKNOWN",
    "Available evidence is insufficient to classify migration state.",
    source,
    destination
  );
}
