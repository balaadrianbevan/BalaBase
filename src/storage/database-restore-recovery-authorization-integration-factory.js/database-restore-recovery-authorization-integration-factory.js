/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION INTEGRATION FACTORY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseRestoreRecoveryAuthorizationEnforcer
} from "./database-restore-recovery-authorization-enforcer.js";

import {
  DatabaseRestoreRecoveryRequestValidator
} from "./database-restore-recovery-request-validator.js";

import {
  DatabaseRestoreRecoveryDecisionValidator
} from "./database-restore-recovery-decision-validator.js";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "./database-restore-recovery-resource-scope-validator.js";

export class DatabaseRestoreRecoveryAuthorizationIntegrationFactory {
  static create(options = {}) {
    const {
      provider,
      revocationStorage,
      replayStorage,
      auditRecorder,
      permissionPolicy,
      clock = () => Date.now(),
      maximumLifetimeMs = 300000
    } = options;

    if (
      !provider ||
      typeof provider.authorize !== "function" ||
      typeof provider.verify !== "function"
    ) {
      throw new TypeError("A valid authorization provider is required.");
    }

    if (
      !revocationStorage ||
      typeof revocationStorage.get !== "function"
    ) {
      throw new TypeError("Revocation storage is required.");
    }

    if (
      !replayStorage ||
      typeof replayStorage.putIfAbsent !== "function"
    ) {
      throw new TypeError("Replay storage is required.");
    }

    if (
      !auditRecorder ||
      typeof auditRecorder.record !== "function"
    ) {
      throw new TypeError("Audit recorder is required.");
    }

    if (
      !permissionPolicy ||
      typeof permissionPolicy.allows !== "function"
    ) {
      throw new TypeError("A permission policy is required.");
    }

    const requestValidator =
      new DatabaseRestoreRecoveryRequestValidator();

    const decisionValidator =
      new DatabaseRestoreRecoveryDecisionValidator({
        clock,
        maximumLifetimeMs
      });

    const resourceScopeValidator =
      new DatabaseRestoreRecoveryResourceScopeValidator();

    const enforcer = new DatabaseRestoreRecoveryAuthorizationEnforcer({
      provider,
      revocationStorage,
      replayStorage,
      auditRecorder,
      permissionPolicy,
      requestValidator,
      decisionValidator,
      resourceScopeValidator,
      clock
    });

    return Object.freeze({
      enforcer,

      async enforce(request) {
        return enforcer.enforce(request);
      },

      async revoke(authorizationId, evidence = {}) {
        if (
          typeof authorizationId !== "string" ||
          !authorizationId.trim()
        ) {
          throw new TypeError("authorizationId is required.");
        }

        const result = await revocationStorage.put(
          authorizationId,
          evidence
        );

        auditRecorder.record({
          eventType: "restore.authorization.revoked",
          authorizationId,
          evidence
        });

        return result;
      }
    });
  }
}
