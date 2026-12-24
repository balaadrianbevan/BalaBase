/*
 * BALABASE AUTHORIZATION INTEGRATION FACTORY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { AuthorizationStorageContract } from "./authorization-storage-contract.js";
import { AuthorizationExecutionGate } from "./authorization-execution-gate.js";
import { AuthorizationHealthProbe } from "./authorization-health-probe.js";
import { AuthorizationLifecycleController } from "./authorization-lifecycle-controller.js";
import { RestoreAuthorizationService } from "./restore-authorization-service.js";

export class AuthorizationIntegrationFactory {
  static create(options = {}) {
    AuthorizationStorageContract.validate({
      revocationStore: options.revocationStorage,
      replayStore: options.replayStorage,
      auditStore: options.auditStorage
    });

    const required = [
      ["provider.authorize", options.provider?.authorize],
      ["provider.verify", options.provider?.verify],
      ["revocationStore.assertNotRevoked", options.revocationStore?.assertNotRevoked],
      ["replayStore.claim", options.replayStore?.claim],
      ["auditRecorder.record", options.auditRecorder?.record]
    ];

    for (const [name, value] of required) {
      if (typeof value !== "function") {
        throw new TypeError(`${name} is required`);
      }
    }

    const executionGate = new AuthorizationExecutionGate({
      provider: options.provider,
      revocationStore: options.revocationStore,
      replayStore: options.replayStore,
      auditRecorder: options.auditRecorder
    });

    const authorizationService = new RestoreAuthorizationService({
      provider: options.provider,
      auditRecorder: options.auditRecorder
    });

    const healthProbe = new AuthorizationHealthProbe({
      provider: options.provider,
      revocationStore: options.revocationStore,
      replayStore: options.replayStore,
      auditRecorder: options.auditRecorder
    });

    const lifecycle = new AuthorizationLifecycleController({
      healthProbe
    });

    return Object.freeze({
      authorizationService,
      executionGate,
      healthProbe,
      lifecycle
    });
  }
}
