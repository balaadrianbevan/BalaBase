/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION INTEGRATION FACTORY
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseRestoreRecoveryAuthorizationProviderAdapter
} from "../database-restore-recovery-authorization-provider-adapter.js/database-restore-recovery-authorization-provider-adapter.js";

import {
  DatabaseRestoreRecoveryAuthorizationDecisionValidator
} from "../database-restore-recovery-authorization-decision-validator.js/database-restore-recovery-authorization-decision-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationVerifier
} from "../database-restore-recovery-authorization-verifier.js/database-restore-recovery-authorization-verifier.js";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "../database-restore-recovery-resource-scope-validator.js/database-restore-recovery-resource-scope-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationRequestValidator
} from "../database-restore-recovery-authorization-request-validator.js/database-restore-recovery-authorization-request-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStore
} from "../database-restore-recovery-authorization-revocation-store.js/database-restore-recovery-authorization-revocation-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "../database-restore-recovery-authorization-replay-store.js/database-restore-recovery-authorization-replay-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "../database-restore-recovery-authorization-lifecycle.js/database-restore-recovery-authorization-lifecycle.js";

import {
  DatabaseRestoreRecoveryRestoreAuthorizationEnforcer
} from "../database-restore-recovery-restore-authorization-enforcer.js/database-restore-recovery-restore-authorization-enforcer.js";

import {
  DatabaseRestoreRecoveryNotificationAuthorizationAdapter
} from "../database-restore-recovery-notification-authorization-adapter.js/database-restore-recovery-notification-authorization-adapter.js";

export class DatabaseRestoreRecoveryAuthorizationIntegrationFactory {
  static create(options = {}) {
    const {
      provider,
      revocationStorage,
      replayStorage,
      auditRecorder,
      permissionPolicy,
      clock = Date.now,
      maximumLifetimeMs = 300000
    } = options;

    if (
      !provider ||
      typeof provider.authorize !== "function" ||
      typeof provider.verify !== "function"
    ) {
      throw new TypeError("Trusted authorization provider required.");
    }

    if (
      !revocationStorage ||
      typeof revocationStorage.get !== "function" ||
      typeof revocationStorage.put !== "function"
    ) {
      throw new TypeError("Persistent revocation storage required.");
    }

    if (
      !replayStorage ||
      typeof replayStorage.putIfAbsent !== "function"
    ) {
      throw new TypeError("Atomic persistent replay storage required.");
    }

    if (
      !auditRecorder ||
      typeof auditRecorder.record !== "function"
    ) {
      throw new TypeError("Authorization audit recorder required.");
    }

    if (
      !permissionPolicy ||
      typeof permissionPolicy.allows !== "function"
    ) {
      throw new TypeError("Authorization permission policy required.");
    }

    if (typeof clock !== "function") {
      throw new TypeError("Valid clock required.");
    }

    if (
      !Number.isSafeInteger(maximumLifetimeMs) ||
      maximumLifetimeMs <= 0
    ) {
      throw new TypeError("Invalid maximum authorization lifetime.");
    }

    const providerAdapter =
      new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
        provider
      });

    const decisionValidator =
      new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
        clock,
        maximumLifetimeMs
      });

    const scopeValidator =
      new DatabaseRestoreRecoveryResourceScopeValidator();

    const authorizationVerifier =
      new DatabaseRestoreRecoveryAuthorizationVerifier({
        permissionPolicy,
        decisionValidator,
        scopeValidator,
        clock
      });

    const revocationStore =
      new DatabaseRestoreRecoveryAuthorizationRevocationStore({
        store: revocationStorage,
        clock
      });

    const replayStore =
      new DatabaseRestoreRecoveryAuthorizationReplayStore({
        store: replayStorage,
        clock
      });

    const requestValidator =
      new DatabaseRestoreRecoveryAuthorizationRequestValidator();

    const authorizationLifecycle =
      new DatabaseRestoreRecoveryAuthorizationLifecycle({
        providerAdapter,
        authorizationVerifier,
        revocationStore,
        replayStore,
        auditRecorder,
        requestValidator,
        clock
      });

    const restoreAuthorizationEnforcer =
      new DatabaseRestoreRecoveryRestoreAuthorizationEnforcer({
        authorizationProvider: authorizationLifecycle
      });

    const notificationAuthorizationAdapter =
      new DatabaseRestoreRecoveryNotificationAuthorizationAdapter({
        authorizationProvider: authorizationLifecycle
      });

    return Object.freeze({
      providerAdapter,
      decisionValidator,
      scopeValidator,
      authorizationVerifier,
      revocationStore,
      replayStore,
      requestValidator,
      authorizationLifecycle,
      restoreAuthorizationEnforcer,
      notificationAuthorizationAdapter,

      async revoke(authorizationId, evidence = {}) {
        return authorizationLifecycle.revoke(
          authorizationId,
          evidence
        );
      }
    });
  }
}
