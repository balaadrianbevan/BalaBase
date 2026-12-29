/*
 * BALABASE SECURITY AUDIT EXTERNAL ANCHOR COORDINATOR
 *
 * Coordinates checkpoints with a host-supplied immutable external store.
 * This module does not pretend that a local database or an in-memory test
 * adapter provides independent immutability.
 */

function validateCheckpoint(checkpoint) {
  if (!checkpoint || !Number.isSafeInteger(checkpoint.sequenceNumber) ||
      checkpoint.sequenceNumber < 1 ||
      typeof checkpoint.eventHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(checkpoint.eventHash)) {
    throw new TypeError("A valid security audit checkpoint is required.");
  }
}

function sameCheckpoint(left, right) {
  return Boolean(left && right &&
    left.sequenceNumber === right.sequenceNumber &&
    left.eventHash === right.eventHash);
}

export class SecurityAuditAnchorError extends Error {
  constructor(message, code = "SECURITY_AUDIT_ANCHOR_ERROR") {
    super(message);
    this.name = "SecurityAuditAnchorError";
    this.code = code;
  }
}

export class BalaBaseSecurityAuditAnchor {
  constructor({ auditStore, anchorStore } = {}) {
    if (!auditStore ||
        typeof auditStore.verifyIntegrity !== "function" ||
        typeof auditStore.getLatestCheckpoint !== "function" ||
        typeof auditStore.getCheckpointAt !== "function") {
      throw new TypeError("A verifiable security audit store is required.");
    }
    if (!anchorStore ||
        typeof anchorStore.appendImmutableAnchor !== "function" ||
        typeof anchorStore.getImmutableAnchor !== "function" ||
        typeof anchorStore.getLatestImmutableAnchor !== "function") {
      throw new TypeError("An external immutable audit anchor store is required.");
    }
    this.auditStore = auditStore;
    this.anchorStore = anchorStore;
  }

  async anchorLatest() {
    const integrity = this.auditStore.verifyIntegrity();
    if (!integrity.valid) {
      throw new SecurityAuditAnchorError(
        "The local security audit chain is invalid.",
        "LOCAL_AUDIT_CHAIN_INVALID"
      );
    }

    const checkpoint = this.auditStore.getLatestCheckpoint();
    const latestExternal = await this.anchorStore.getLatestImmutableAnchor();
    if (!checkpoint) {
      if (latestExternal) {
        validateCheckpoint(latestExternal);
        throw new SecurityAuditAnchorError(
          "The local audit database is empty but an external immutable anchor exists.",
          "LOCAL_AUDIT_BEHIND_EXTERNAL_ANCHOR"
        );
      }
      return { anchored: false, reason: "NO_AUDIT_EVENTS" };
    }
    validateCheckpoint(checkpoint);

    if (latestExternal) {
      validateCheckpoint(latestExternal);
      if (latestExternal.sequenceNumber > checkpoint.sequenceNumber) {
        throw new SecurityAuditAnchorError(
          "The local audit database is behind its latest external immutable anchor.",
          "LOCAL_AUDIT_BEHIND_EXTERNAL_ANCHOR"
        );
      }
      const locallyAnchoredHistory = this.auditStore.getCheckpointAt(
        latestExternal.sequenceNumber
      );
      if (!locallyAnchoredHistory) {
        throw new SecurityAuditAnchorError(
          "The local audit database is missing history covered by its latest external anchor.",
          "ANCHORED_HISTORY_MISSING"
        );
      }
      if (!sameCheckpoint(locallyAnchoredHistory, latestExternal)) {
        throw new SecurityAuditAnchorError(
          "The local audit history conflicts with its latest external immutable anchor.",
          "EXTERNAL_ANCHOR_HISTORY_MISMATCH"
        );
      }
    }

    const existing = await this.anchorStore.getImmutableAnchor(checkpoint.sequenceNumber);
    if (existing && !sameCheckpoint(existing, checkpoint)) {
      throw new SecurityAuditAnchorError(
        "An immutable anchor already exists with a different checkpoint.",
        "IMMUTABLE_ANCHOR_CONFLICT"
      );
    }

    if (!existing) {
      // The provider must implement this as create-only/conditional storage:
      // an existing sequence must never be overwritten. Concurrent anchor
      // workers may race to create the same checkpoint; resolve that race by
      // reading back the winner and accepting only an identical value.
      try {
        await this.anchorStore.appendImmutableAnchor(checkpoint);
      } catch (error) {
        const concurrentWinner = await this.anchorStore.getImmutableAnchor(checkpoint.sequenceNumber);
        if (!sameCheckpoint(concurrentWinner, checkpoint)) throw error;
      }
    }

    const persisted = await this.anchorStore.getImmutableAnchor(checkpoint.sequenceNumber);
    if (!sameCheckpoint(persisted, checkpoint)) {
      throw new SecurityAuditAnchorError(
        "The external provider did not persist the requested checkpoint.",
        "ANCHOR_PERSISTENCE_UNCONFIRMED"
      );
    }

    return { anchored: true, ...checkpoint };
  }

  async verifyAnchoredHistory() {
    const integrity = this.auditStore.verifyIntegrity();
    if (!integrity.valid) {
      return {
        valid: false,
        reason: "LOCAL_AUDIT_CHAIN_INVALID",
        checkedEvents: integrity.checkedEvents
      };
    }

    const anchor = await this.anchorStore.getLatestImmutableAnchor();
    if (!anchor) {
      return {
        valid: false,
        anchored: false,
        reason: "NO_EXTERNAL_ANCHOR",
        checkedEvents: integrity.checkedEvents
      };
    }
    validateCheckpoint(anchor);

    const localCheckpoint = this.auditStore.getCheckpointAt(anchor.sequenceNumber);
    if (!localCheckpoint) {
      return {
        valid: false,
        anchored: true,
        reason: "ANCHORED_HISTORY_MISSING",
        anchoredSequenceNumber: anchor.sequenceNumber
      };
    }
    if (!sameCheckpoint(localCheckpoint, anchor)) {
      return {
        valid: false,
        anchored: true,
        reason: "ANCHORED_CHECKPOINT_MISMATCH",
        anchoredSequenceNumber: anchor.sequenceNumber
      };
    }

    const latest = this.auditStore.getLatestCheckpoint();
    return {
      valid: true,
      anchored: true,
      anchoredSequenceNumber: anchor.sequenceNumber,
      latestSequenceNumber: latest?.sequenceNumber || 0,
      unanchoredEvents: (latest?.sequenceNumber || 0) - anchor.sequenceNumber
    };
  }
}
