/*
 * BALABASE RESTORE SERVER RUNTIME FACTORY
 * Version: 1.0.0
 * Composes trusted sessions, project authorization, persistent
 * single-use authorization, Tigris restore and append-only audit.
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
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
import { DatabaseRestoreRecoveryProjectAuthorizationProvider } from "../database-restore-recovery-authorization-provider.js";
import { DatabaseRestoreRecoveryPermissionPolicy } from "../database-restore-recovery-permission-policy.js";

import { TigrisRemoteRestoreService } from "../tigris-remote-restore-service.js";
import { TigrisRemoteRecoveryCoordinator } from "../tigris-remote-recovery-coordinator.js";
import { TigrisRemoteRecoveryWorkspaceManager } from "../tigris-remote-recovery-workspace-manager.js";

import { RestoreServerBridgeFactory } from "./restore-server-bridge-factory.js";
import { RestoreRuntimeAuditRecorder } from "./restore-runtime-audit-recorder.js";
import { getTrustedUserId } from "../../security/security-context.js";
import { PERMISSIONS } from "../../security/permissions.js";

function cookieValue(request, name) {
  const header = request?.headers?.cookie;
  if (typeof header !== "string") return null;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;

    if (part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim();
      return value || null;
    }
  }

  return null;
}

function httpError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  error.code = code;
  return error;
}

export class RestoreServerRuntimeFactory {
  static create(options = {}) {
    if (
      !options.objectStorage ||
      typeof options.objectStorage.getObject !== "function" ||
      typeof options.objectStorage.listObjects !== "function"
    ) {
      throw new TypeError("A configured Tigris object storage provider is required.");
    }

    if (
      typeof options.securityContextAuthenticator?.authenticateSession !== "function" ||
      typeof options.projectAuthorization?.authorize !== "function"
    ) {
      throw new TypeError("Trusted session authentication and project authorization are required.");
    }

    if (
      typeof options.allowedOrigin !== "string" ||
      !options.allowedOrigin.trim()
    ) {
      throw new TypeError("A configured application origin is required.");
    }

    if (options.isProduction === true && options.isPersistent !== true) {
      throw new Error("Production remote restore requires a persistent authorization database.");
    }

    const databasePath = options.authorizationDatabasePath ??
      "./data/balabase-restore-authorization.sqlite";
    if (typeof databasePath !== "string" || !databasePath.trim()) {
      throw new TypeError("A valid restore authorization database path is required.");
    }

    const workspaceDirectory = options.workspaceDirectory ??
      "./data/restore-workspaces";
    const secureCookies = options.secureCookies === true;
    const sessionCookieName = secureCookies
      ? "__Host-balabase_session"
      : "balabase_session";
    const clock = options.clock ?? Date.now;

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    mkdirSync(dirname(resolve(databasePath)), { recursive: true });

    let database = null;
    let bridge = null;
    let closed = false;

    try {
      database = new DatabaseSync(databasePath);

      const durabilityConfiguration = configureSQLiteDurability(database, {
        journalMode: "DELETE",
        synchronous: "FULL",
        busyTimeout: 5000,
        foreignKeys: true
      });

      const durability = verifySQLiteDurability(
        database,
        durabilityConfiguration.requested
      );

      if (!durability.valid) {
        throw new Error("Restore authorization database durability verification failed.");
      }

      AuthorizationSchemaInitializer.initialize(database);

      const auditStore = new SQLiteAuthorizationAuditAdapter({ database });
      const revocationStorage = new SQLiteAuthorizationRevocationAdapter({ database });
      const replayStorage = new SQLiteAuthorizationReplayAdapter({ database });

      const authorizationAuditRecorder =
        new DatabaseRestoreRecoveryAuthorizationAuditRecorder({
          auditStore,
          clock
        });

      const provider = new DatabaseRestoreRecoveryProjectAuthorizationProvider({
        projectAuthorization: options.projectAuthorization,
        clock
      });

      const authorization = DatabaseRestoreRecoveryAuthorizationIntegrationFactory.create({
        provider,
        revocationStorage,
        replayStorage,
        auditRecorder: authorizationAuditRecorder,
        permissionPolicy: new DatabaseRestoreRecoveryPermissionPolicy({
          permissions: ["database.restore"]
        }),
        clock
      });

      const restoreService = new TigrisRemoteRestoreService({
        objectStorage: options.objectStorage
      });

      const workspaceManager = new TigrisRemoteRecoveryWorkspaceManager({
        rootDirectory: workspaceDirectory
      });

      const coordinator = new TigrisRemoteRecoveryCoordinator({
        restoreService,
        workspaceManager
      });

      const runtimeAuditRecorder = new RestoreRuntimeAuditRecorder({
        auditStore
      });

      bridge = RestoreServerBridgeFactory.create({
        allowedOrigin: options.allowedOrigin,
        authorizationLifecycle: authorization.authorizationLifecycle,
        auditRecorder: runtimeAuditRecorder,
        maximumBodyBytes: options.maximumBodyBytes ?? 65536,
        clock,

        authenticate: async request => {
          const token = cookieValue(request, sessionCookieName);
          if (!token) {
            throw httpError("Authentication is required.", 401, "AUTHENTICATION_REQUIRED");
          }

          const securityContext =
            await options.securityContextAuthenticator.authenticateSession(token);
          const principalId = getTrustedUserId(securityContext);

          if (!principalId) {
            throw httpError("Authentication is required.", 401, "INVALID_SESSION");
          }

          return { principalId, securityContext };
        },

        authorizeProject: async ({
          securityContext,
          principalId,
          projectId
        }) => {
          const decision = await options.projectAuthorization.authorize({
            securityContext,
            projectId,
            permission: PERMISSIONS.DATABASE_RESTORE
          });

          return (
            decision?.authorized === true &&
            decision.userId === principalId &&
            decision.projectId === projectId
          );
        },

        resolveResourceId: async ({ restoreRequest }) =>
          "file-metadata:" + restoreRequest.snapshotId,

        restoreExecutor: (request, consumedAuthorization) =>
          coordinator.restore({
            request,
            authorization: consumedAuthorization
          }),

        healthChecks: [
          async () => {
            database.prepare("SELECT 1").get();
            return verifySQLiteDurability(
              database,
              durabilityConfiguration.requested
            ).valid;
          },
          async () => {
            const result = await options.objectStorage.listObjects({
              prefix: "database/file-metadata/",
              maxKeys: 1
            });
            return Array.isArray(result?.objects);
          }
        ]
      });
    } catch (error) {
      try {
        bridge?.close();
      } catch {}
      try {
        database?.close();
      } catch {}
      try {
        options.objectStorage.close?.();
      } catch {}
      throw error;
    }

    return Object.freeze({
      start() {
        if (closed) throw new Error("Restore server runtime is closed.");
        return bridge.start();
      },

      handle(request, response) {
        if (closed) {
          if (!response.headersSent && !response.writableEnded) {
            response.writeHead(503, {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store"
            });
            response.end(JSON.stringify({
              success: false,
              error: "Restore service is unavailable."
            }));
          }
          return Promise.resolve(true);
        }
        return bridge.handle(request, response);
      },

      health() {
        if (closed) return Promise.resolve({ healthy: false, checks: [] });
        return bridge.health();
      },

      async close() {
        if (closed) return;
        closed = true;
        let closeError = null;
        try {
          await bridge.close();
        } catch (error) {
          closeError = error;
        }
        try {
          database.close();
        } catch (error) {
          closeError ??= error;
        }
        try {
          await options.objectStorage.close?.();
        } catch (error) {
          closeError ??= error;
        }
        if (closeError) throw closeError;
      }
    });
  }
}
