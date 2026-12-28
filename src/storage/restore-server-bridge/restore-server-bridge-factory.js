/*
 * BALABASE RESTORE SERVER BRIDGE FACTORY
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import {
  RestoreIntegrationFactory
} from "../restore-runtime-integration/restore-integration-factory.js";

import {
  RestoreRouteMatcher
} from "../restore-runtime-integration/restore-route-matcher.js";

import {
  TrustedIdentityResolver
} from "./trusted-identity-resolver.js";

import {
  RestoreOriginPolicy
} from "./restore-origin-policy.js";

import {
  RestoreRouteDispatcher
} from "./restore-route-dispatcher.js";

export class RestoreServerBridgeFactory {
  static create(options = {}) {
    const identityResolver = new TrustedIdentityResolver({
      authenticate: options.authenticate,
      authorizeProject: options.authorizeProject,
      resolveResourceId: options.resolveResourceId
    });

    const integration = RestoreIntegrationFactory.create({
      authorizationLifecycle: options.authorizationLifecycle,
      restoreExecutor: options.restoreExecutor,
      auditRecorder: options.auditRecorder,
      identityResolver: (request, projectId, restoreRequest) =>
        identityResolver.resolve(request, projectId, restoreRequest),
      healthChecks: options.healthChecks,
      maximumBodyBytes: options.maximumBodyBytes,
      clock: options.clock
    });

    const matcher = new RestoreRouteMatcher();

    const originPolicy = new RestoreOriginPolicy({
      allowedOrigin: options.allowedOrigin
    });

    const dispatcher = new RestoreRouteDispatcher({
      handler: integration.handler,
      matcher,
      originPolicy
    });

    return Object.freeze({
      runtime: integration.runtime,

      async start() {
        return integration.start();
      },

      async close() {
        return integration.close();
      },

      async health() {
        return integration.health();
      },

      async handle(request, response) {
        return dispatcher.handle(request, response);
      }
    });
  }
}
