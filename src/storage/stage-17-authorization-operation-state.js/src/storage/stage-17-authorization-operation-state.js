/*
 * BALABASE AUTHORIZATION OPERATION STATE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

const TRANSITIONS = Object.freeze({
  created: ["authorized", "denied", "failed"],
  authorized: ["executing", "failed"],
  executing: ["succeeded", "failed"],
  succeeded: [],
  denied: [],
  failed: []
});

export class Stage17AuthorizationOperationState {
  constructor(options = {}) {
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("Clock must be a function");
    }

    this.operations = new Map();
  }

  create(operationId, authorizationId) {
    this.validateId(operationId);
    this.validateId(authorizationId);

    if (this.operations.has(operationId)) {
      throw new Error("Operation already exists");
    }

    const record = Object.freeze({
      operationId,
      authorizationId,
      state: "created",
      createdAt: this.now(),
      updatedAt: this.now()
    });

    this.operations.set(operationId, record);
    return record;
  }

  transition(operationId, nextState) {
    this.validateId(operationId);

    const current = this.operations.get(operationId);

    if (!current) {
      throw new Error("Unknown operation");
    }

    if (!TRANSITIONS[current.state]?.includes(nextState)) {
      throw new Error(
        `Invalid transition: ${current.state} -> ${nextState}`
      );
    }

    const updated = Object.freeze({
      ...current,
      state: nextState,
      updatedAt: this.now()
    });

    this.operations.set(operationId, updated);
    return updated;
  }

  get(operationId) {
    this.validateId(operationId);
    return this.operations.get(operationId) ?? null;
  }

  now() {
    const value = this.clock();

    if (!Number.isSafeInteger(value)) {
      throw new Error("Invalid operation clock");
    }

    return value;
  }

  validateId(value) {
    if (
      typeof value !== "string" ||
      !value.trim()
    ) {
      throw new TypeError("Operation identifier is required");
    }
  }
}
