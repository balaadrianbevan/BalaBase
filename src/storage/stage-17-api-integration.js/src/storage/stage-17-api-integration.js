/*
 * BALABASE STAGE 17 API INTEGRATION
 * Version: 1.0.0
 *
 * Assembles the HTTP-facing restore authorization
 * integration using explicitly supplied dependencies.
 *
 * FOR THE GLORY OF YAHUAH
 */

import {
  Stage17AuthenticatedIdentityProvider
} from "./stage-17-authenticated-identity-provider.js";

import {
  Stage17RestorePermissionMiddleware
} from "./stage-17-restore-permission-middleware.js";

import {
  Stage17RestoreHttpController
} from "./stage-17-restore-http-controller.js";

import {
  Stage17RestoreRouteRegistrar
} from "./stage-17-restore-route-registrar.js";

import {
  Stage17AuthorizationHealthEndpoint
} from "./stage-17-authorization-health-endpoint.js";

export class Stage17ApiIntegration {
  static create(options = {}) {
    if (typeof options.getTrustedIdentity !== "function") {
      throw new TypeError("Trusted identity provider is required.");
    }

    if (typeof options.checkPermission !== "function") {
      throw new TypeError("Permission checker is required.");
    }

    if (
      typeof options.authenticationMiddleware !== "function"
    ) {
      throw new TypeError("Authentication middleware is required.");
    }

    if (!options.runtime?.routeHandler) {
      throw new TypeError("Stage 17 runtime is required.");
    }

    if (!options.runtime?.readiness) {
      throw new TypeError("Runtime readiness is required.");
    }

    const identityProvider =
      new Stage17AuthenticatedIdentityProvider({
        getTrustedIdentity: options.getTrustedIdentity
      });

    const permissionGuard =
      new Stage17RestorePermissionMiddleware({
        identityProvider,
        checkPermission: options.checkPermission
      });

    const controller =
      new Stage17RestoreHttpController({
        routeHandler: options.runtime.routeHandler
      });

    const registrar =
      new Stage17RestoreRouteRegistrar({
        controller,
        authenticationMiddleware:
          options.authenticationMiddleware,
        permissionMiddleware: permissionGuard.handle(),
        path: options.restorePath
      });

    const healthEndpoint =
      new Stage17AuthorizationHealthEndpoint({
        readiness: options.runtime.readiness
      });

    return Object.freeze({
      identityProvider,
      permissionGuard,
      controller,
      registrar,
      healthEndpoint
    });
  }
}
