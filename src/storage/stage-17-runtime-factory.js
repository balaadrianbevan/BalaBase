/*
 * BALABASE STAGE 17 RUNTIME FACTORY
 * Version: 1.0.0
 *
 * Builds the restore authorization runtime
 * from explicitly injected dependencies.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  Stage17TrustedPrincipalResolver
} from "./stage-17-trusted-principal-resolver.js";

import {
  Stage17RestoreRequestContext
} from "./stage-17-restore-request-context.js";

import {
  Stage17RestoreAuthorizationBinding
} from "./stage-17-restore-authorization-binding.js";

import {
  Stage17RestoreCoordinatorAdapter
} from "./stage-17-restore-coordinator-adapter.js";

import {
  Stage17RestoreRouteHandler
} from "./stage-17-restore-route-handler.js";

import {
  Stage17RuntimeReadiness
} from "./stage-17-runtime-readiness.js";

import {
  Stage17RuntimeLifecycle
} from "./stage-17-runtime-lifecycle.js";

export class Stage17RuntimeFactory {
  static create(options = {}) {
    if (typeof options.resolveTrustedIdentity !== "function") {
      throw new TypeError("Trusted identity resolver is required.");
    }

    if (!options.authorizationLifecycle) {
      throw new TypeError("Authorization lifecycle is required.");
    }

    if (!options.restoreCoordinator) {
      throw new TypeError("Restore coordinator is required.");
    }

    const principalResolver = new Stage17TrustedPrincipalResolver({
      resolve: options.resolveTrustedIdentity
    });

    const contextFactory = new Stage17RestoreRequestContext({
      principalResolver,
      clock: options.clock
    });

    const authorizationBinding =
      new Stage17RestoreAuthorizationBinding({
        authorizationLifecycle: options.authorizationLifecycle
      });

    const restoreAdapter = new Stage17RestoreCoordinatorAdapter({
      coordinator: options.restoreCoordinator,
      authorizationBinding
    });

    const routeHandler = new Stage17RestoreRouteHandler({
      contextFactory,
      restoreAdapter,
      auditRecorder: options.auditRecorder
    });

    const readiness = new Stage17RuntimeReadiness({
      dependencies: {
        principalResolver,
        contextFactory,
        authorizationLifecycle: options.authorizationLifecycle,
        restoreCoordinator: options.restoreCoordinator,
        restoreAdapter
      }
    });

    const lifecycle = new Stage17RuntimeLifecycle({
      resources: options.resources || []
    });

    return Object.freeze({
      principalResolver,
      contextFactory,
      authorizationBinding,
      restoreAdapter,
      routeHandler,
      readiness,
      lifecycle
    });
  }
}
