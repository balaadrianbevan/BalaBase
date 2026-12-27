/*
 * BALABASE RESTORE INTEGRATION FACTORY
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreDependencyValidator } from "./restore-dependency-validator.js";
import { RestoreRequestBodyReader } from "./restore-request-body-reader.js";
import { TigrisRemoteRestoreRequestValidator } from "./tigris-remote-restore-request-validator.js";
import { RestoreRouteMatcher } from "./restore-route-matcher.js";
import { RestoreTrustedContextResolver } from "./restore-trusted-context-resolver.js";
import { RestoreHttpHandler } from "./restore-http-handler.js";
import { RestoreRuntimeComposition } from "../stage-17-runtime/restore-runtime-composition.js";

export class RestoreIntegrationFactory {
  static create(options = {}) {
    const dependencies = RestoreDependencyValidator.validate(options);

    const coordinatorAdapter = {
      restore: ({ request, authorization }) =>
        dependencies.restoreExecutor(request, authorization)
    };

    const runtime = RestoreRuntimeComposition.create({
      authorizationLifecycle: dependencies.authorizationLifecycle,
      restoreCoordinator: coordinatorAdapter,
      auditRecorder: dependencies.auditRecorder,
      healthChecks: dependencies.healthChecks,
      clock: dependencies.clock
    });

    const bodyReader = new RestoreRequestBodyReader({
      maximumBytes: dependencies.maximumBodyBytes
    });

    const requestValidator = new TigrisRemoteRestoreRequestValidator();
    const routeMatcher = new RestoreRouteMatcher();

    const contextResolver = new RestoreTrustedContextResolver({
      identityResolver: (request, projectId, restoreRequest) =>
        dependencies.identityResolver(request, projectId, restoreRequest)
    });

    const handler = new RestoreHttpHandler({
      runtime,
      bodyReader,
      requestValidator,
      routeMatcher,
      contextResolver
    });

    return Object.freeze({
      runtime,
      handler,

      start() {
        return runtime.lifecycle.start();
      },

      close() {
        return runtime.lifecycle.stop();
      },

      health() {
        return runtime.health.inspect();
      }
    });
  }
}
