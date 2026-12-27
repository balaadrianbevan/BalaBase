/*
 * BALABASE STAGE 17 AUTHORIZATION INTEGRATION FACTORY
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  Stage17TrustedContextValidator
} from "./stage-17-trusted-context-validator.js";

import {
  Stage17RestoreRequestValidator
} from "./stage-17-restore-request-validator.js";

import {
  Stage17ResourceScopeValidator
} from "./stage-17-resource-scope-validator.js";

import {
  Stage17AuthorizationDecisionValidator
} from "./stage-17-authorization-decision-validator.js";

import {
  Stage17RestorePermissionPolicy
} from "./stage-17-restore-permission-policy.js";

import {
  Stage17AuthorizationAuditAdapter
} from "./stage-17-authorization-audit-adapter.js";

import {
  Stage17RestoreExecutionGate
} from "./stage-17-restore-execution-gate.js";

import {
  Stage17AuthorizationHealthCheck
} from "./stage-17-authorization-health-check.js";

export class Stage17AuthorizationIntegrationFactory {
  static create(options = {}) {
    const required = [
      "authorizationLifecycle",
      "restoreService",
      "auditStore",
      "replayStore",
      "revocationStore"
    ];

    for (const key of required) {
      if (!options[key]) {
        throw new TypeError(`${key} is required`);
      }
    }

    const contextValidator =
      new Stage17TrustedContextValidator();

    const requestValidator =
      new Stage17RestoreRequestValidator();

    const scopeValidator =
      new Stage17ResourceScopeValidator();

    const decisionValidator =
      new Stage17AuthorizationDecisionValidator({
        clock: options.clock,
        maximumLifetimeMs: options.maximumLifetimeMs
      });

    const permissionPolicy =
      new Stage17RestorePermissionPolicy();

    const auditAdapter =
      new Stage17AuthorizationAuditAdapter({
        auditStore: options.auditStore,
        clock: options.clock
      });

    const executionGate =
      new Stage17RestoreExecutionGate({
        authorizationLifecycle:
          options.authorizationLifecycle,
        restoreService: options.restoreService,
        requestValidator,
        contextValidator,
        scopeValidator
      });

    const healthCheck =
      new Stage17AuthorizationHealthCheck({
        lifecycle: options.authorizationLifecycle,
        auditStore: options.auditStore,
        replayStore: options.replayStore,
        revocationStore: options.revocationStore
      });

    return Object.freeze({
      contextValidator,
      requestValidator,
      scopeValidator,
      decisionValidator,
      permissionPolicy,
      auditAdapter,
      executionGate,
      healthCheck
    });
  }
}
