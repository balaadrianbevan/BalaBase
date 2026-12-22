
/*
 * BALABASE AUTHORIZATION INTEGRATION FACTORY
 * Version: 1.0.0
 *
 * Constructs and connects the trusted authorization
 * provider, decision verifier, revocation store,
 * replay store, audit recorder and execution adapters.
 *
 * Provides a shared authorization lifecycle for
 * database restoration and notification workers.
 *
 * Fails closed when required dependencies are missing.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  DatabaseRestoreRecoveryAuthorizationProviderAdapter
} from "./database-restore-recovery-authorization-provider-adapter.js";

import {
  DatabaseRestoreRecoveryAuthorizationDecisionValidator
} from "./database-restore-recovery-authorization-decision-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationVerifier
} from "./database-restore-recovery-authorization-verifier.js";

import {
  DatabaseRestoreRecoveryResourceScopeValidator
} from "./database-restore-recovery-resource-scope-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationRequestValidator
} from "./database-restore-recovery-authorization-request-validator.js";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStore
} from "./database-restore-recovery-authorization-revocation-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "./database-restore-recovery-authorization-replay-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationLifecycle
} from "./database-restore-recovery-authorization-lifecycle.js";

import {
  DatabaseRestoreRecoveryRestoreAuthorizationEnforcer
} from "./database-restore-recovery-restore-authorization-enforcer.js";

import {
  DatabaseRestoreRecoveryNotificationAuthorizationAdapter
} from "./database-restore-recovery-notification-authorization-adapter.js";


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
      throw new TypeError(
        "Trusted authorization provider required"
      );
    }

    if (
      !revocationStorage ||
      typeof revocationStorage.get !== "function" ||
      typeof revocationStorage.put !== "function"
    ) {
      throw new TypeError(
        "Persistent revocation storage required"
      );
    }

    if (
      !replayStorage ||
      typeof replayStorage.putIfAbsent !== "function"
    ) {
      throw new TypeError(
        "Atomic persistent replay storage required"
      );
    }

    if (
      !auditRecorder ||
      typeof auditRecorder.record !== "function"
    ) {
      throw new TypeError(
        "Authorization audit recorder required"
      );
    }

    if (
      !permissionPolicy ||
      typeof permissionPolicy.allows !== "function"
    ) {
      throw new TypeError(
        "Authorization permission policy required"
      );
    }

    if (typeof clock !== "function") {
      throw new TypeError("Valid clock required");
    }

    if (
      !Number.isSafeInteger(maximumLifetimeMs) ||
      maximumLifetimeMs <= 0
    ) {
      throw new TypeError(
        "Invalid maximum authorization lifetime"
      );
    }

    // 1. Trusted provider adapter.

    const providerAdapter =
      new DatabaseRestoreRecoveryAuthorizationProviderAdapter({
        provider
      });

    // 2. Authorization decision validator.

    const decisionValidator =
      new DatabaseRestoreRecoveryAuthorizationDecisionValidator({
        clock,
        maximumLifetimeMs
      });

    // 3. Resource scope validator.

    const scopeValidator =
      new DatabaseRestoreRecoveryResourceScopeValidator();

    // 4. Complete authorization verifier.

    const authorizationVerifier =
      new DatabaseRestoreRecoveryAuthorizationVerifier({
        permissionPolicy,
        decisionValidator,
        scopeValidator
      });

    // 5. Persistent revocation store.

    const revocationStore =
      new DatabaseRestoreRecoveryAuthorizationRevocationStore({
        store: revocationStorage
      });

    // 6. Atomic replay protection store.

    const replayStore =
      new DatabaseRestoreRecoveryAuthorizationReplayStore({
        store: replayStorage
      });

    // 7. Authorization request validator.

    const requestValidator =
      new DatabaseRestoreRecoveryAuthorizationRequestValidator();

    // 8. Shared authorization lifecycle.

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

    // 9. Database restore authorization enforcer.

    const restoreAuthorizationEnforcer =
      new DatabaseRestoreRecoveryRestoreAuthorizationEnforcer({
        authorizationProvider: authorizationLifecycle
      });

    // 10. Notification worker authorization adapter.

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

      async revoke(authorizationId, evidence) {
        return authorizationLifecycle.revoke(
          authorizationId,
          evidence
        );
      }
    });
  }
}
