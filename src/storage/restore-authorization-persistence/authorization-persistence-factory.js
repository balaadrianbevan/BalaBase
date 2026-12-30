/*
 * BALABASE AUTHORIZATION PERSISTENCE FACTORY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import {
  AuthorizationSchemaInitializer
} from "./authorization-schema-initializer.js";

import {
  AuthorizationRevocationStorage
} from "./authorization-revocation-storage.js";

import {
  AuthorizationReplayStorage
} from "./authorization-replay-storage.js";

import {
  AuthorizationAuditRecorder
} from "./authorization-audit-recorder.js";

export class AuthorizationPersistenceFactory {
  static create(options = {}) {
    const {
      database,
      config = {},
      isProduction = false,
      isPersistent = false,
      clock = () => Date.now()
    } = options;

    if (!database || typeof database.prepare !== "function") {
      throw new TypeError("A SQLite-compatible database is required.");
    }

    if (typeof database.exec !== "function") {
      throw new TypeError("Database exec() is required.");
    }

    if (isProduction && !isPersistent) {
      throw new Error(
        "Production restore authorization requires persistent storage."
      );
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    AuthorizationSchemaInitializer.initialize(database);

    const revocationStorage = new AuthorizationRevocationStorage({
      database,
      clock
    });

    const replayStorage = new AuthorizationReplayStorage({
      database,
      clock
    });

    const auditRecorder = new AuthorizationAuditRecorder({
      database,
      clock
    });

    return Object.freeze({
      revocationStorage,
      replayStorage,
      auditRecorder,
      isPersistent: Boolean(isPersistent),
      isProduction: Boolean(isProduction),
      config: Object.freeze({ ...config })
    });
  }
}