/*
 * BALABASE AUTHORIZATION PERSISTENCE FACTORY
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { AuthorizationSchemaInitializer } from "./authorization-schema-initializer.js";
import { AuthorizationDatabaseValidator } from "./authorization-database-validator.js";
import { AuthorizationPersistenceConfig } from "./authorization-persistence-config.js";
import { SQLiteAuthorizationRevocationAdapter } from "./sqlite-authorization-revocation-adapter.js";
import { SQLiteAuthorizationReplayAdapter } from "./sqlite-authorization-replay-adapter.js";
import { SQLiteAuthorizationAuditAdapter } from "./sqlite-authorization-audit-adapter.js";
import { AuthorizationAuditChainVerifier } from "./authorization-audit-chain-verifier.js";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStore
} from "../database-restore-recovery-authorization-revocation-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationReplayStore
} from "../database-restore-recovery-authorization-replay-store.js";

import {
  DatabaseRestoreRecoveryAuthorizationAuditRecorder
} from "../database-restore-recovery-authorization-audit-recorder.js";

export class AuthorizationPersistenceFactory {
  static create(options = {}) {
    const database = options.database;

    AuthorizationDatabaseValidator.assertOpen(database);

    const config = AuthorizationPersistenceConfig.create(
      options.config
    );

    if (
      options.isProduction === true &&
      options.isPersistent !== true
    ) {
      throw new Error("Production requires persistent authorization storage");
    }

    database.exec(`PRAGMA busy_timeout = ${config.busyTimeoutMs}`);

    AuthorizationSchemaInitializer.initialize(database);

    const revocationStorage =
      new SQLiteAuthorizationRevocationAdapter({ database });

    const replayStorage =
      new SQLiteAuthorizationReplayAdapter({ database });

    const auditStorage =
      new SQLiteAuthorizationAuditAdapter({ database });

    const clock = options.clock ?? Date.now;

    const revocationStore =
      new DatabaseRestoreRecoveryAuthorizationRevocationStore({
        store: revocationStorage,
        clock
      });

    const replayStore =
      new DatabaseRestoreRecoveryAuthorizationReplayStore({
        store: replayStorage,
        clock
      });

    const auditRecorder =
      new DatabaseRestoreRecoveryAuthorizationAuditRecorder({
        auditStore: auditStorage,
        clock
      });

    const auditVerifier = new AuthorizationAuditChainVerifier();

    return Object.freeze({
      config,
      revocationStorage,
      replayStorage,
      auditStorage,
      revocationStore,
      replayStore,
      auditRecorder,
      auditVerifier
    });
  }
}
