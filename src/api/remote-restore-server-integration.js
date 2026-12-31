/*
 * BALABASE REMOTE RESTORE SERVER COMPOSITION
 * Keeps remote recovery opt-in and requires infrastructure-verified persistence.
 * FOR THE GLORY OF YAHUAH
 */
import { BalaBaseRateLimiter } from "../security/rate-limiter.js";
import { TigrisObjectStorage } from "../storage/tigris-object-storage.js";
import { RestoreServerRuntimeFactory } from "../storage/restore-server-bridge/restore-server-runtime-factory.js";
import { createRestoreServerRegistration } from "../storage/restore-server-bridge/restore-server-registration.js";

function createRateLimitMiddleware(limiter) {
  return {
    middleware(handler) {
      return async (request, response) => {
        const address = request.socket?.remoteAddress;
        if (typeof address !== "string" || !address.trim()) {
          response.writeHead(503, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
          });
          response.end(JSON.stringify({
            success: false,
            code: "RESTORE_RATE_LIMIT_UNAVAILABLE",
            error: "Restore request protection is unavailable."
          }));
          return;
        }
        const result = limiter.consume("restore:" + address, {
          windowMs: 60_000,
          maxRequests: 5
        });
        if (!result.allowed) {
          response.writeHead(429, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "Retry-After": String(Math.max(1, Math.ceil(result.retryAfterMs / 1000)))
          });
          response.end(JSON.stringify({
            success: false,
            code: "RATE_LIMIT_EXCEEDED",
            error: "Too many restore requests. Please try again later."
          }));
          return;
        }
        return handler(request, response);
      };
    }
  };
}

export function createRemoteRestoreServerIntegration(options = {}) {
  const env = options.env ?? process.env;
  const flag = env.BALABASE_REMOTE_RESTORE_ENABLED ?? "false";
  if (flag !== "true" && flag !== "false") {
    throw new Error("BALABASE_REMOTE_RESTORE_ENABLED must be true or false.");
  }
  const enabled = flag === "true";
  let runtime = null;

  if (enabled) {
    const assessment = options.persistentStorageAssessment;
    if (assessment?.configured !== true || assessment?.mountVerified !== true) {
      throw new Error("Remote restore requires an infrastructure-verified persistent data mount.");
    }

    const storageFactory = options.storageFactory ?? TigrisObjectStorage;
    const objectStorage = storageFactory.fromEnvironment(env);
    if (!objectStorage) {
      throw new Error("Remote restore requires BALABASE_BACKUP_STORAGE_PROVIDER=tigris and valid Tigris configuration.");
    }

    const runtimeFactory = options.runtimeFactory ?? RestoreServerRuntimeFactory;
    try {
      runtime = runtimeFactory.create({
        objectStorage,
        securityContextAuthenticator: options.securityContextAuthenticator,
        projectAuthorization: options.projectAuthorization,
        allowedOrigin: options.allowedOrigin,
        secureCookies: options.secureCookies === true,
        isProduction: options.secureCookies === true,
        isPersistent: true,
        authorizationDatabasePath: env.BALABASE_RESTORE_AUTHORIZATION_DATABASE_PATH || "./data/balabase-restore-authorization.sqlite",
        workspaceDirectory: env.BALABASE_RESTORE_WORKSPACE_DIRECTORY || "./data/restore-workspaces"
      });
    } catch (error) {
      try {
        objectStorage.close?.();
      } catch {}
      throw error;
    }
  }

  const limiter = options.rateLimiter ?? new BalaBaseRateLimiter({
    windowMs: 60_000,
    maxRequests: 5,
    maxKeys: 10_000
  });
  const registration = createRestoreServerRegistration({
    enabled,
    runtime,
    rateLimiter: createRateLimitMiddleware(limiter)
  });

  return Object.freeze({ enabled, runtime, registration });
}
