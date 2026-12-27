/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME FACTORY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { RestoreAuthorizationRuntimeConfigValidator }
  from "./runtime-config-validator.js";
import { RestoreAuthorizationRuntimeState }
  from "./runtime-state.js";
import { RestoreAuthorizationDependencyValidator }
  from "./runtime-dependency-validator.js";

import { AuthorizationPersistenceFactory }
  from "../restore-authorization-persistence/authorization-persistence-factory.js";

import { DatabaseRestoreRecoveryProjectAuthorizationProvider }
  from "../database-restore-recovery-authorization-provider.js";

import { DatabaseRestoreRecoveryAuthorizationIntegrationFactory }
  from "../database-restore-recovery-authorization-integration-factory.js";

export class RestoreAuthorizationRuntimeFactory {
  static create(options = {}) {
    const config = RestoreAuthorizationRuntimeConfigValidator.validate(
      options
    );

    const state = new RestoreAuthorizationRuntimeState();
    state.transition("starting");

    try {
      const persistence = AuthorizationPersistenceFactory.create({
        database: config.database,
        config: config.persistenceConfig,
        isProduction: config.isProduction,
        isPersistent: config.isPersistent,
        clock: config.clock
      });

      const provider =
        new DatabaseRestoreRecoveryProjectAuthorizationProvider({
          projectAuthorization: config.projectAuthorization,
          clock: config.clock,
          maximumLifetimeMs: config.maximumLifetimeMs
        });

      const authorization =
        DatabaseRestoreRecoveryAuthorizationIntegrationFactory.create({
          provider,
          revocationStorage: persistence.revocationStorage,
          replayStorage: persistence.replayStorage,
          auditRecorder: persistence.auditRecorder,
          permissionPolicy: config.permissionPolicy,
          clock: config.clock,
          maximumLifetimeMs: config.maximumLifetimeMs
        });

      const dependencies = {
        persistence,
        authorization,
        projectAuthorization: config.projectAuthorization,
        permissionPolicy: config.permissionPolicy
      };

      RestoreAuthorizationDependencyValidator.validate(dependencies);

      const runtime = {
        persistence,
        authorization,
        provider,
        state,
        config: Object.freeze({
          isProduction: config.isProduction,
          isPersistent: config.isPersistent,
          maximumLifetimeMs: config.maximumLifetimeMs
        })
      };

      state.transition("ready");

      return Object.freeze(runtime);
    } catch (error) {
      state.transition("failed", error.message);
      throw error;
    }
  }
}
