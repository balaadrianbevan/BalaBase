/*
 * BALABASE AUTHORIZATION OPERATION STATE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

const TRANSITIONS = Object.freeze({
  pending: ["authorized", "denied"],
  authorized: ["consumed", "revoked", "failed"],
  consumed: ["completed", "failed"],
  revoked: [],
  denied: [],
  completed: [],
  failed: []
});

export class AuthorizationOperationState {
  constructor() {
    this.state = "pending";
  }

  transition(next) {
    if (!TRANSITIONS[this.state]?.includes(next)) {
      throw new Error(
        `Invalid authorization transition: ${this.state} -> ${next}`
      );
    }

    this.state = next;
    return this.state;
  }

  getState() {
    return this.state;
  }

  isTerminal() {
    return TRANSITIONS[this.state]?.length === 0;
  }
}
