/*
 * BALABASE PLATFORM RESTORE SERVER RUNTIME FACTORY
 * Version: 1.0.0
 * Wires persistent single-use operator authorization to all-target recovery.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { configureSQLiteDurability } from "../sqlite-durability-policy.js";
import { verifySQLiteDurability } from "../sqlite-durability-verifier.js";
import { AuthorizationSchemaInitializer } from "../restore-authorization-persistence/authorization-schema-initializer.js";
import { SQLiteAuthorizationAuditAdapter } from "../restore-authorization-persistence/sqlite-authorization-audit-adapter.js";
import { SQLiteAuthorizationReplayAdapter } from "../restore-authorization-persistence/sqlite-authorization-replay-adapter.js";
import { SQLiteAuthorizationRevocationAdapter } from "../restore-authorization-persistence/sqlite-authorization-revocation-adapter.js";
import { DatabaseRestoreRecoveryAuthorizationAuditRecorder } from "../database-restore-recovery-authorization-audit-recorder.js";
import { DatabaseRestoreRecoveryAuthorizationIntegrationFactory } from "../database-restore-recovery-authorization-integration-factory.js";
import { DatabaseRestoreRecoveryPermissionPolicy } from "../database-restore-recovery-permission-policy.js";
import { PlatformOperatorAuthorization } from "../../security/platform-operator-authorization.js";
import { PlatformOperatorRestoreAuthorizationProvider } from "../platform-operator-restore-authorization-provider.js";
import { TigrisRemoteRestoreService } from "../tigris-remote-restore-service.js";
import { TigrisRemoteRecoveryWorkspaceManager } from "../tigris-remote-recovery-workspace-manager.js";
import { PlatformDatabaseRestoreCoordinator } from "../platform-database-restore-coordinator.js";
import { PlatformRestoreHttpHandler } from "./platform-restore-http-handler.js";

export class PlatformRestoreServerRuntimeFactory {
  static create(options = {}) {
    if (!options.objectStorage || typeof options.objectStorage.getObject !== "function" || typeof options.objectStorage.listObjects !== "function") throw new TypeError("A remote object storage provider with read and listing support is required.");
    if (typeof options.securityContextAuthenticator?.authenticateSession !== "function") throw new TypeError("Trusted session authentication is required.");
    if (!Array.isArray(options.operatorIds) || options.operatorIds.length === 0) throw new TypeError("An explicit platform operator allowlist is required.");
    if (typeof options.allowedOrigin !== "string" || !options.allowedOrigin.trim()) throw new TypeError("An allowed application origin is required.");
    if (options.isProduction === true && options.isPersistent !== true) throw new Error("Production platform restore requires persistent authorization storage.");
    if (!Array.isArray(options.targets) || options.targets.length === 0) throw new TypeError("Registered database backup targets are required.");

    const databasePath = options.authorizationDatabasePath ?? "./data/balabase-platform-restore-authorization.sqlite";
    mkdirSync(dirname(resolve(databasePath)), { recursive: true });
    let database;
    let closed = false;
    try {
      database = new DatabaseSync(databasePath);
      const durabilityConfig = configureSQLiteDurability(database, {
        journalMode: "DELETE", synchronous: "FULL", busyTimeout: 5000, foreignKeys: true
      });
      if (!verifySQLiteDurability(database, durabilityConfig.requested).valid) throw new Error("Platform restore authorization database durability verification failed.");
      AuthorizationSchemaInitializer.initialize(database);
      const auditStore = new SQLiteAuthorizationAuditAdapter({ database });
      const authorizationAuditRecorder = new DatabaseRestoreRecoveryAuthorizationAuditRecorder({ auditStore });
      const operatorAuthorization = new PlatformOperatorAuthorization({ operatorIds: options.operatorIds });
      const provider = new PlatformOperatorRestoreAuthorizationProvider({ authorization: operatorAuthorization });
      const authorization = DatabaseRestoreRecoveryAuthorizationIntegrationFactory.create({
        provider,
        revocationStorage: new SQLiteAuthorizationRevocationAdapter({ database }),
        replayStorage: new SQLiteAuthorizationReplayAdapter({ database }),
        auditRecorder: authorizationAuditRecorder,
        permissionPolicy: new DatabaseRestoreRecoveryPermissionPolicy({ permissions: ["platform.database.restore"] })
      });
      const restoreService = new TigrisRemoteRestoreService({ objectStorage: options.objectStorage });
      const workspaceManager = new TigrisRemoteRecoveryWorkspaceManager({
        rootDirectory: options.workspaceDirectory ?? "./data/platform-restore-workspaces"
      });
      const coordinator = new PlatformDatabaseRestoreCoordinator({
        objectStorage: options.objectStorage,
        restoreService,
        workspaceManager,
        targets: options.targets
      });
      const getLatestBackupSet = async () => {
        const objects = typeof options.objectStorage.listAllObjects === "function"
          ? await options.objectStorage.listAllObjects({ prefix: "backup-sets/", maxObjects: 10000 })
          : (await options.objectStorage.listObjects({ prefix: "backup-sets/", maxKeys: 1000 })).objects;
        const candidates = objects
          .filter(item => /^backup-sets\/[a-f0-9-]{36}\/manifest\.json$/i.test(item.key))
          .sort((left, right) => Date.parse(right.lastModified ?? 0) - Date.parse(left.lastModified ?? 0));
        for (const candidate of candidates) {
          const object = await options.objectStorage.getObject({ key: candidate.key });
          const bytes = Buffer.from(object.body);
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          if (object.sha256 !== sha256) continue;
          let manifest;
          try { manifest = JSON.parse(bytes.toString("utf8")); } catch { continue; }
          if (manifest?.version !== 1 || candidate.key !== "backup-sets/" + manifest.backupSetId + "/manifest.json" ||
              !Array.isArray(manifest.targets) || manifest.targets.length !== options.targets.length ||
              manifest.consistency?.mode !== "sequential-coordinated" || manifest.consistency.atomicSnapshot !== false) continue;
          return Object.freeze({
            backupSetId: manifest.backupSetId,
            backupSetSha256: sha256,
            createdAt: manifest.createdAt,
            targetCount: manifest.targets.length,
            consistency: manifest.consistency,
            verified: true
          });
        }
        return null;
      };
      const handler = new PlatformRestoreHttpHandler({
        securityContextAuthenticator: options.securityContextAuthenticator,
        authorizationLifecycle: authorization.authorizationLifecycle,
        coordinator,
        allowedOrigin: options.allowedOrigin,
        secureCookies: options.secureCookies,
        maximumBodyBytes: options.maximumBodyBytes ?? 65536,
        isPlatformOperator: context => operatorAuthorization.isOperator(context),
        getLatestBackupSet,
        recordExecution: async event => authorizationAuditRecorder.record({
          eventType: event.success ? "platform.database.restore.staged" : "platform.database.restore.failed",
          authorizationId: event.authorization.authorizationId,
          principalId: event.authorization.principalId,
          action: "platform.database.restore",
          resourceId: event.resourceId,
          projectId: null,
          operatorReference: event.authorization.operatorReference,
          authorized: event.success,
          ...(event.reason ? { reason: event.reason } : {})
        })
      });

      return Object.freeze({
        async handle(request, response) {
          if (closed) {
            if (!response.headersSent && !response.writableEnded) {
              response.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
              response.end(JSON.stringify({ success: false, error: "Platform restore is unavailable." }));
            }
            return true;
          }
          return handler.handle(request, response);
        },
        async health() {
          if (closed) return { healthy: false, authorizationStorage: false, remoteStorage: false };
          try {
            const durability = verifySQLiteDurability(database, durabilityConfig.requested);
            const listing = await options.objectStorage.listObjects({ prefix: "database/", maxKeys: 1 });
            const remoteStorage = Array.isArray(listing?.objects);
            return {
              healthy: durability.valid && remoteStorage,
              authorizationStorage: durability.valid,
              remoteStorage,
              remoteProvider: "tigris"
            };
          } catch {
            return { healthy: false, authorizationStorage: false, remoteStorage: false, remoteProvider: "tigris" };
          }
        },
        async close() {
          if (closed) return;
          database.close();
          closed = true;
        }
      });
    } catch (error) {
      try { database?.close(); } catch {}
      throw error;
    }
  }
}
