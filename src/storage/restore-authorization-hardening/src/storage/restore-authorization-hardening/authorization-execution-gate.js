/*
 * BALABASE AUTHORIZATION EXECUTION GATE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { AuthorizationDecisionContract } from "./authorization-decision-contract.js";
import { AuthorizationRequestBinding } from "./authorization-request-binding.js";

export class AuthorizationExecutionGate {
  constructor(options = {}) {
    for (const method of ["verify"]) {
      if (typeof options.provider?.[method] !== "function") {
        throw new TypeError(`provider.${method} is required`);
      }
    }

    if (typeof options.revocationStore?.assertNotRevoked !== "function") {
      throw new TypeError("revocationStore.assertNotRevoked is required");
    }

    if (typeof options.replayStore?.claim !== "function") {
      throw new TypeError("replayStore.claim is required");
    }

    if (typeof options.auditRecorder?.record !== "function") {
      throw new TypeError("auditRecorder.record is required");
    }

    this.provider = options.provider;
    this.revocationStore = options.revocationStore;
    this.replayStore = options.replayStore;
    this.auditRecorder = options.auditRecorder;
  }

  async consume(decision, request) {
    AuthorizationDecisionContract.validate(decision);
    AuthorizationRequestBinding.assert(decision, request);

    if (!(await this.provider.verify(decision, request))) {
      throw new Error("Authorization verification failed");
    }

    await this.revocationStore.assertNotRevoked(
      decision.authorizationId
    );

    await this.replayStore.claim(decision.authorizationId, {
      expiresAt: decision.expiresAt,
      principalId: decision.principalId,
      action: decision.action,
      resourceId: decision.resourceId,
      projectId: decision.projectId,
      operatorReference: decision.operatorReference
    });

    await this.revocationStore.assertNotRevoked(
      decision.authorizationId
    );

    await this.auditRecorder.record({
      ...decision,
      consumedAt: Date.now(),
      eventType: "authorization-consumed"
    });

    return Object.freeze({
      authorizationId: decision.authorizationId,
      principalId: decision.principalId,
      projectId: decision.projectId,
      resourceId: decision.resourceId,
      action: decision.action,
      consumed: true
    });
  }
}
