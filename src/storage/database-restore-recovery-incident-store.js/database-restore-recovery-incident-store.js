
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT STORE
 * Version: 1.0.0
 *
 * Persists active recovery incidents and incident history.
 * Uses atomic replacement and validates stored state.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

export class DatabaseRestoreRecoveryIncidentStore {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      options.filePath.trim() === ""
    ) {
      throw new TypeError("filePath is required");
    }

    const historyLimit = options.historyLimit ?? 500;

    if (
      !Number.isInteger(historyLimit) ||
      historyLimit < 1 ||
      historyLimit > 100000
    ) {
      throw new RangeError(
        "historyLimit must be between 1 and 100000"
      );
    }

    this.filePath = resolve(options.filePath);
    this.historyLimit = historyLimit;
  }

  emptyState() {
    return {
      version: 1,
      activeIncidentKey: null,
      incidents: []
    };
  }

  validateState(state) {
    if (
      !state ||
      typeof state !== "object" ||
      state.version !== 1 ||
      !Array.isArray(state.incidents) ||
      !(
        state.activeIncidentKey === null ||
        typeof state.activeIncidentKey === "string"
      )
    ) {
      throw new Error("Invalid recovery incident store");
    }

    for (const incident of state.incidents) {
      if (
        !incident ||
        typeof incident !== "object" ||
        typeof incident.incidentKey !== "string" ||
        typeof incident.status !== "string" ||
        !["active", "resolved"].includes(incident.status)
      ) {
        throw new Error("Invalid recovery incident record");
      }
    }

    const active = state.incidents.filter(
      incident => incident.status === "active"
    );

    if (active.length > 1) {
      throw new Error("Multiple active incidents are not supported");
    }

    if (
      active.length === 0 &&
      state.activeIncidentKey !== null
    ) {
      throw new Error("Active incident key has no active record");
    }

    if (
      active.length === 1 &&
      active[0].incidentKey !== state.activeIncidentKey
    ) {
      throw new Error("Active incident key does not match record");
    }

    return state;
  }

  readState() {
    if (!existsSync(this.filePath)) {
      return this.emptyState();
    }

    const metadata = lstatSync(this.filePath);

    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw new Error(
        "Incident store must be a regular, non-symlink file"
      );
    }

    let state;

    try {
      state = JSON.parse(
        readFileSync(this.filePath, "utf8")
      );
    } catch {
      throw new Error("Incident store contains invalid JSON");
    }

    return this.validateState(state);
  }

  writeState(state) {
    this.validateState(state);

    const directory = dirname(this.filePath);
    mkdirSync(directory, { recursive: true });

    const temporaryPath =
      `${this.filePath}.${randomUUID()}.tmp`;

    let descriptor;

    try {
      descriptor = openSync(
        temporaryPath,
        "wx",
        0o600
      );

      const content = JSON.stringify(state);

      const { writeFileSync: writeFile } = awaitlessFs();
      writeFile(descriptor, content, "utf8");

      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;

      renameSync(temporaryPath, this.filePath);

      try {
        const directoryDescriptor = openSync(directory, "r");

        try {
          fsyncSync(directoryDescriptor);
        } finally {
          closeSync(directoryDescriptor);
        }
      } catch {
        // Directory synchronization is not supported on every platform.
      }
    } catch (error) {
      if (descriptor !== undefined) {
        closeSync(descriptor);
      }

      try {
        unlinkSync(temporaryPath);
      } catch {
        // Temporary file may not exist.
      }

      throw error;
    }
  }

  getState() {
    return JSON.parse(JSON.stringify(this.readState()));
  }

  getActiveIncident() {
    const state = this.readState();

    return state.incidents.find(
      incident => incident.status === "active"
    ) ?? null;
  }

  list() {
    return this.getState().incidents;
  }

  activate(options = {}) {
    const {
      incidentKey,
      issueCodes = [],
      destinationPath = null
    } = options;

    if (
      typeof incidentKey !== "string" ||
      incidentKey.trim() === ""
    ) {
      throw new TypeError("incidentKey is required");
    }

    if (
      !Array.isArray(issueCodes) ||
      issueCodes.some(code => typeof code !== "string")
    ) {
      throw new TypeError("issueCodes must be an array of strings");
    }

    const state = this.readState();

    if (state.activeIncidentKey === incidentKey) {
      return state.incidents.find(
        incident =>
          incident.incidentKey === incidentKey &&
          incident.status === "active"
      );
    }

    if (state.activeIncidentKey !== null) {
      throw new Error("Another recovery incident is already active");
    }

    const incident = {
      incidentId: randomUUID(),
      incidentKey,
      issueCodes: [...new Set(issueCodes)].sort(),
      destinationPath,
      status: "active",
      openedAt: new Date().toISOString(),
      resolvedAt: null
    };

    state.incidents.push(incident);
    state.activeIncidentKey = incidentKey;

    state.incidents = state.incidents.slice(
      -this.historyLimit
    );

    this.writeState(state);

    return incident;
  }

  resolve(options = {}) {
    const { incidentKey } = options;

    const state = this.readState();

    if (state.activeIncidentKey === null) {
      return null;
    }

    if (
      incidentKey !== undefined &&
      incidentKey !== state.activeIncidentKey
    ) {
      throw new Error("Incident key does not match active incident");
    }

    const incident = state.incidents.find(
      item =>
        item.incidentKey === state.activeIncidentKey &&
        item.status === "active"
    );

    if (!incident) {
      throw new Error("Active incident record is missing");
    }

    incident.status = "resolved";
    incident.resolvedAt = new Date().toISOString();
    state.activeIncidentKey = null;

    this.writeState(state);

    return incident;
  }
}

function awaitlessFs() {
  return {
    writeFileSync: (descriptor, content, encoding) => {
      const { writeFileSync } = requireUnavailable();
      return writeFileSync(descriptor, content, encoding);
    }
  };
}

function requireUnavailable() {
  throw new Error("Internal write helper unavailable");
}
