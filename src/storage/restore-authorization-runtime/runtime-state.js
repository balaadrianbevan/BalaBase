/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME STATE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

const STATES = Object.freeze({
  CREATED: "created",
  STARTING: "starting",
  READY: "ready",
  DEGRADED: "degraded",
  STOPPING: "stopping",
  STOPPED: "stopped",
  FAILED: "failed"
});

export class RestoreAuthorizationRuntimeState {
  constructor() {
    this.state = STATES.CREATED;
    this.reason = null;
    this.changedAt = Date.now();
  }

  transition(next, reason = null) {
    if (!Object.values(STATES).includes(next)) {
      throw new TypeError("Unknown runtime state.");
    }

    const allowed = {
      created: ["starting", "stopping", "stopped", "failed"],
      starting: ["ready", "degraded", "failed", "stopping"],
      ready: ["degraded", "stopping", "failed"],
      degraded: ["ready", "stopping", "failed"],
      stopping: ["stopped", "failed"],
      stopped: [],
      failed: ["stopping", "stopped"]
    };

    if (!allowed[this.state].includes(next)) {
      throw new Error(`Invalid runtime transition: ${this.state} -> ${next}`);
    }

    this.state = next;
    this.reason = reason;
    this.changedAt = Date.now();

    return this.snapshot();
  }

  snapshot() {
    return Object.freeze({
      state: this.state,
      reason: this.reason,
      changedAt: this.changedAt
    });
  }

  isReady() {
    return this.state === STATES.READY;
  }
}

export { STATES as RESTORE_AUTHORIZATION_RUNTIME_STATES };
