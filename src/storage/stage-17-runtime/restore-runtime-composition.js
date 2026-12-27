/*
 * BALABASE RESTORE RUNTIME COMPOSITION
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { RuntimeDependencyValidator } from "./runtime-dependency-validator.js";
import { RuntimeStateManager } from "./runtime-state-manager.js";
import { AuthorizationRuntimeBridge } from "./authorization-runtime-bridge.js";
import { RestoreExecutionAdapter } from "./restore-execution-adapter.js";
import { RuntimeAuditBridge } from "./runtime-audit-bridge.js";
import { RuntimeHealthProbe } from "./runtime-health-probe.js";
import { RuntimeLifecycleController } from "./runtime-lifecycle-controller.js";

export class RestoreRuntimeComposition {
  static create(options = {}) {
    const dependencies = RuntimeDependencyValidator.validate(options);

    const stateManager = new RuntimeStateManager();

    const authorization = new AuthorizationRuntimeBridge({
      authorizationLifecycle: dependencies.authorizationLifecycle
    });

    const execution = new RestoreExecutionAdapter({
      restoreCoordinator: dependencies.restoreCoordinator
    });

    const audit = new RuntimeAuditBridge({
      auditRecorder: dependencies.auditRecorder,
      clock: dependencies.clock
    });

    const health = new RuntimeHealthProbe({
      checks: dependencies.healthChecks
    });

    const lifecycle = new RuntimeLifecycleController({
      stateManager,
      healthProbe: health,
      resources: options.resources ?? []
    });

    return Object.freeze({
      stateManager,
      authorization,
      execution,
      audit,
      health,
      lifecycle,

      async restore(context, request) {
        if (!stateManager.isReady()) {
          throw new Error("Restore runtime is not ready");
        }

        const authorizationResult = await authorization.authorize(context);

        const operationId = context.operationId;

        if (
          typeof operationId !== "string" ||
          operationId.trim() === ""
        ) {
          throw new Error("Trusted operation ID is required");
        }

        await audit.record({
          eventType: "restore.authorization.consumed",
          operationId,
          authorizationId: authorizationResult.authorizationId,
          principalId: authorizationResult.principalId,
          projectId: authorizationResult.projectId,
          outcome: "authorized"
        });

        try {
          const result = await execution.execute(
            request,
            authorizationResult
          );

          await audit.record({
            eventType: "restore.execution.completed",
            operationId,
            authorizationId: authorizationResult.authorizationId,
            principalId: authorizationResult.principalId,
            projectId: authorizationResult.projectId,
            outcome: "succeeded"
          });

          return result;
        } catch (error) {
          await audit.record({
            eventType: "restore.execution.failed",
            operationId,
            authorizationId: authorizationResult.authorizationId,
            principalId: authorizationResult.principalId,
            projectId: authorizationResult.projectId,
            outcome: "failed"
          });

          throw error;
        }
      }
    });
  }
}
