
/*
 * BALABASE NOTIFICATION OPERATIONAL INCIDENT REPORTER
 * Version: 1.0.0
 *
 * Records operational incidents through an injected
 * persistent incident store.
 *
 * Does not automatically recover or retry notifications.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

const ALLOWED_TYPES = new Set([
  "notification-provider-failure",
  "notification-failure-persistence-error",
  "notification-acknowledgement-uncertain",
  "notification-worker-failure",
  "notification-queue-capacity-reached",
  "notification-worker-heartbeat-stale"
]);

export class DatabaseRestoreRecoveryNotificationIncidentReporter {
  constructor(options = {}) {
    const { incidentStore } = options;

    if (
      !incidentStore ||
      typeof incidentStore.append !== "function"
    ) {
      throw new TypeError(
        "An incidentStore with append() is required"
      );
    }

    this.incidentStore = incidentStore;
  }

  record(event = {}) {
    const { type, details = {} } = event;

    if (!ALLOWED_TYPES.has(type)) {
      throw new TypeError("Unsupported notification incident type");
    }

    if (
      details === null ||
      typeof details !== "object" ||
      Array.isArray(details)
    ) {
      throw new TypeError("Incident details must be an object");
    }

    const incident = {
      incidentId: randomUUID(),
      category: "notification-operational",
      type,
      details,
      status: "open",
      createdAt: Date.now()
    };

    this.incidentStore.append(incident);

    return { ...incident };
  }
}
