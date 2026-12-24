/*
 * BALABASE RUNTIME STATE MANAGER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_TRANSITIONS = Object.freeze({
  created: ["starting", "stopped"],
  starting: ["ready", "failed", "stopping"],
  ready: ["stopping", "failed"],
  failed: ["stopping", "stopped"],
  stopping: ["stopped", "failed"],
  stopped: ["starting"]
});

export class RuntimeStateManager {
  constructor() {
    this.state = "created";
    this.changedAt = Date.now();
    this.failure = null;
  }

  transition(nextState, details = null) {
    const allowed = ALLOWED_TRANSITIONS[this.state];

    if (!allowed?.includes(nextState)) {
      throw new Error(
        `Invalid runtime transition: ${this.state} -> ${nextState}`
      );
    }

    this.state = nextState;
    this.changedAt = Date.now();

    if (nextState === "failed") {
      this.failure = details ?? "Unspecified runtime failure";
    }

    if (nextState === "ready") {
      this.failure = null;
    }

    return this.snapshot();
  }

  snapshot() {
    return Object.freeze({
      state: this.state,
      changedAt: this.changedAt,
      failure: this.failure
    });
  }

  isReady() {
    return this.state === "ready";
  }
}
