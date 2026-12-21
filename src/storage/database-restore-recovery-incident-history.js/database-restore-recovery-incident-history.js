
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT HISTORY
 * Version: 1.0.0
 *
 * Provides safe filtering and summaries of persisted
 * recovery incident history.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryIncidentHistory {
  constructor(options = {}) {
    if (
      !options.incidentStore ||
      typeof options.incidentStore.list !== "function"
    ) {
      throw new TypeError("Valid incidentStore is required");
    }

    this.incidentStore = options.incidentStore;
  }

  list(options = {}) {
    const {
      status,
      limit = 100
    } = options;

    if (
      status !== undefined &&
      !["active", "resolved"].includes(status)
    ) {
      throw new TypeError("Invalid incident status");
    }

    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100000
    ) {
      throw new RangeError("Invalid history limit");
    }

    let incidents = this.incidentStore.list();

    if (!Array.isArray(incidents)) {
      throw new Error("Incident store returned invalid history");
    }

    if (status !== undefined) {
      incidents = incidents.filter(
        incident => incident.status === status
      );
    }

    return incidents
      .slice(-limit)
      .reverse()
      .map(incident => ({
        ...incident,
        issueCodes: [...incident.issueCodes]
      }));
  }

  getSummary() {
    const incidents = this.incidentStore.list();

    if (!Array.isArray(incidents)) {
      throw new Error("Incident store returned invalid history");
    }

    const active = incidents.filter(
      incident => incident.status === "active"
    ).length;

    const resolved = incidents.filter(
      incident => incident.status === "resolved"
    ).length;

    return {
      total: incidents.length,
      active,
      resolved
    };
  }
}
