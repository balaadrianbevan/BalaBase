/*
 * BALABASE AUTHORIZATION AUDIT INTEGRITY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

const GENESIS = "0".repeat(64);

export class Stage17AuthorizationAuditIntegrity {
  constructor(options = {}) {
    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      throw new TypeError("Audit store is required");
    }

    this.auditStore = options.auditStore;
    this.previousHash = options.previousHash ?? GENESIS;
    this.sequence = options.sequence ?? 0;
    this.queue = Promise.resolve();

    if (!/^[a-f0-9]{64}$/i.test(this.previousHash)) {
      throw new TypeError("Invalid previous audit hash");
    }

    if (
      !Number.isSafeInteger(this.sequence) ||
      this.sequence < 0
    ) {
      throw new TypeError("Invalid audit sequence");
    }
  }

  append(event = {}) {
    const operation = this.queue.then(
      () => this.appendOne(event)
    );

    this.queue = operation.catch(() => {});
    return operation;
  }

  async appendOne(event) {
    if (
      typeof event.eventType !== "string" ||
      !event.eventType.trim()
    ) {
      throw new TypeError("Audit event type is required");
    }

    const sequence = this.sequence + 1;

    const payload = Object.freeze({
      sequence,
      previousHash: this.previousHash,
      eventType: event.eventType,
      authorizationId: event.authorizationId ?? null,
      principalId: event.principalId ?? null,
      projectId: event.projectId ?? null,
      resourceId: event.resourceId ?? null,
      operatorReference: event.operatorReference ?? null,
      timestamp: event.timestamp ?? Date.now()
    });

    const hash = createHash("sha256")
      .update(JSON.stringify(payload), "utf8")
      .digest("hex");

    const record = Object.freeze({
      ...payload,
      hash
    });

    await this.auditStore.append(record);

    this.sequence = sequence;
    this.previousHash = hash;

    return record;
  }

  getState() {
    return Object.freeze({
      sequence: this.sequence,
      previousHash: this.previousHash
    });
  }
}
