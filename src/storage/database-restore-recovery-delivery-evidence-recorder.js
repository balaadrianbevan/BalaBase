/*
 * BALABASE DELIVERY EVIDENCE RECORDER
 * Version: 1.0.0
 *
 * Records notification delivery lifecycle evidence.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_EVENTS = new Set([
  "delivery-started",
  "provider-acknowledged",
  "provider-rejected",
  "delivery-uncertain",
  "outbox-marked-sent",
  "outbox-marked-failed"
]);

export class DatabaseRestoreRecoveryDeliveryEvidenceRecorder {
  constructor(options = {}) {
    if (
      !options.evidenceStore ||
      typeof options.evidenceStore.append !== "function"
    ) {
      throw new TypeError("evidenceStore is required");
    }

    this.evidenceStore = options.evidenceStore;
  }

  record(options = {}) {
    const {
      notificationId,
      executionId = null,
      type,
      details = {}
    } = options;

    if (
      typeof notificationId !== "string" ||
      !notificationId.trim()
    ) {
      throw new TypeError("notificationId is required");
    }

    if (!ALLOWED_EVENTS.has(type)) {
      throw new Error("Unsupported delivery evidence event");
    }

    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new TypeError("details must be an object");
    }

    return this.evidenceStore.append({
      notificationId,
      executionId,
      type,
      details
    });
  }
}
