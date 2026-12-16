
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY API
 * Module: Authenticated Migration Recovery Routes
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Security:
 * - Trusted session authentication.
 * - Project-scoped authorization.
 * - Deny-by-default permissions.
 * - User identity derived from trusted context.
 * - No client-supplied user identity.
 * - No automatic migration retries.
 */

import {
  DatabaseShardMigrationRecoveryError
} from "../storage/database-shard-migration-recovery-manager.js";

export class DatabaseShardMigrationRecoveryRoutesError
  extends Error {
  constructor(message, code = "RECOVERY_API_ERROR") {
    super(message);
    this.name = "DatabaseShardMigrationRecoveryRoutesError";
    this.code = code;
  }
}

function sendJSON(response, statusCode, data) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Pragma": "no-cache"
  });

  response.end(JSON.stringify(data));
}

function parseCookies(header = "") {
  const cookies = {};

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");

    if (separator < 1) {
      continue;
    }

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (!name || Object.hasOwn(cookies, name)) {
      continue;
    }

    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = "";
    }
  }

  return cookies;
}

function validateIdentifier(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 128
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      `Invalid ${label}.`,
      "INVALID_INPUT"
    );
  }

  return value.trim();
}

function mapError(error) {
  const code = error?.code || "RECOVERY_API_ERROR";

  const forbidden = new Set([
    "PROJECT_ACCESS_DENIED",
    "PERMISSION_DENIED",
    "RECOVERY_NOT_AUTHORIZED"
  ]);

  const notFound = new Set([
    "HISTORY_NOT_FOUND"
  ]);

  const conflict = new Set([
    "NOT_RECOVERABLE",
    "HISTORY_CHANGED",
    "RECOVERY_ALREADY_RUNNING"
  ]);

  if (forbidden.has(code)) {
    return {
      status: 403,
      body: {
        success: false,
        error: "Access denied.",
        code
      }
    };
  }

  if (notFound.has(code)) {
    return {
      status: 404,
      body: {
        success: false,
        error: "Migration recovery record not found.",
        code
      }
    };
  }

  if (conflict.has(code)) {
    return {
      status: 409,
      body: {
        success: false,
        error: "Migration recovery conflict.",
        code
      }
    };
  }

  if (code === "INVALID_INPUT") {
    return {
      status: 400,
      body: {
        success: false,
        error: "Invalid request.",
        code
      }
    };
  }

  return {
    status: 500,
    body: {
      success: false,
      error: "Migration recovery operation failed.",
      code
    }
  };
}

export function createDatabaseShardMigrationRecoveryRoutes(
  options = {}
) {
  const {
    recoveryManager,
    securityContext,
    projectAuthorization,
    readPermission,
    recoveryPermission,
    cookieName
  } = options;

  if (
    !recoveryManager ||
    typeof recoveryManager.inspectMigration !== "function" ||
    typeof recoveryManager.reconcileMigration !== "function" ||
    typeof recoveryManager.listRecoverableMigrations !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A valid recovery manager is required.",
      "RECOVERY_MANAGER_REQUIRED"
    );
  }

  if (
    !securityContext ||
    typeof securityContext.authenticateSession !== "function" ||
    typeof securityContext.getTrustedUserId !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A trusted security context is required.",
      "SECURITY_CONTEXT_REQUIRED"
    );
  }

  if (
    !projectAuthorization ||
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "Project authorization is required.",
      "PROJECT_AUTHORIZATION_REQUIRED"
    );
  }

  if (
    typeof readPermission !== "string" ||
    !readPermission.trim() ||
    typeof recoveryPermission !== "string" ||
    !recoveryPermission.trim()
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "Registered read and recovery permissions are required.",
      "PERMISSIONS_REQUIRED"
    );
  }

  if (
    typeof cookieName !== "string" ||
    !cookieName.trim()
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A session cookie name is required.",
      "COOKIE_NAME_REQUIRED"
    );
  }

  async function authenticate(request) {
    const cookies = parseCookies(
      request.headers?.cookie || ""
    );

    const token = cookies[cookieName];

    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 256
    ) {
      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Authentication required.",
        "INVALID_SESSION"
      );
    }

    let context;

    try {
      context =
        await securityContext.authenticateSession(token);
    } catch {
      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Authentication required.",
        "INVALID_SESSION"
      );
    }

    let userId;

    try {
      userId =
        securityContext.getTrustedUserId(context);
    } catch {
      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Trusted identity verification failed.",
        "INVALID_SESSION"
      );
    }

    return {
      context,
      userId: validateIdentifier(userId, "authenticated user ID")
    };
  }

  async function authorizeProject(
    userId,
    projectId,
    permission
  ) {
    const access =
      await projectAuthorization.requireAccess({
        userId,
        projectId,
        permission
      });

    if (
      !access ||
      access.authorized !== true ||
      access.userId !== userId ||
      access.projectId !== projectId
    ) {
      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Project access denied.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    return access;
  }

  async function handle(request, response) {
    try {
      const method = request.method;

      if (
        !["GET", "POST"].includes(method)
      ) {
        response.setHeader("Allow", "GET, POST");

        return sendJSON(response, 405, {
          success: false,
          error: "Method not allowed.",
          code: "METHOD_NOT_ALLOWED"
        });
      }

      const url = new URL(
        request.url,
        "http://balabase.local"
      );

      const pathname = url.pathname.replace(/\/+$/, "");

      const match = pathname.match(
        /^\/api\/database\/projects\/([^/]+)\/migration-recovery(?:\/([^/]+))?(?:\/([^/]+))?$/
      );

      if (!match) {
        return sendJSON(response, 404, {
          success: false,
          error: "Recovery endpoint not found.",
          code: "ROUTE_NOT_FOUND"
        });
      }

      const projectId = validateIdentifier(
        decodeURIComponent(match[1]),
        "project ID"
      );

      const action = match[2] || null;
      const planId = match[3]
        ? validateIdentifier(
            decodeURIComponent(match[3]),
            "plan ID"
          )
        : null;

      const identity = await authenticate(request);

      const userId = identity.userId;

      /*
       * GET /api/database/projects/:projectId/migration-recovery
       *
       * Lists recoverable migrations.
       */

      if (
        method === "GET" &&
        action === null &&
        planId === null
      ) {
        await authorizeProject(
          userId,
          projectId,
          readPermission
        );

        const records =
          recoveryManager.listRecoverableMigrations(
            userId,
            projectId
          );

        return sendJSON(response, 200, {
          success: true,
          projectId,
          count: records.length,
          records
        });
      }

      /*
       * GET /api/database/projects/:projectId/migration-recovery/inspect/:planId
       *
       * Read-only storage inspection.
       */

      if (
        method === "GET" &&
        action === "inspect" &&
        planId
      ) {
        await authorizeProject(
          userId,
          projectId,
          readPermission
        );

        const history =
          recoveryManager.historyStore.getByPlanId(
            planId,
            userId
          );

        if (
          !history ||
          history.projectId !== projectId
        ) {
          return sendJSON(response, 404, {
            success: false,
            error: "Migration not found.",
            code: "HISTORY_NOT_FOUND"
          });
        }

        const result =
          await recoveryManager.inspectMigration(
            planId,
            userId
          );

        return sendJSON(response, 200, {
          success: true,
          result
        });
      }

      /*
       * POST /api/database/projects/:projectId/migration-recovery/reconcile/:planId
       *
       * Explicitly authorized reconciliation.
       */

      if (
        method === "POST" &&
        action === "reconcile" &&
        planId
      ) {
        await authorizeProject(
          userId,
          projectId,
          recoveryPermission
        );

        const history =
          recoveryManager.historyStore.getByPlanId(
            planId,
            userId
          );

        if (
          !history ||
          history.projectId !== projectId
        ) {
          return sendJSON(response, 404, {
            success: false,
            error: "Migration not found.",
            code: "HISTORY_NOT_FOUND"
          });
        }

        const result =
          await recoveryManager.reconcileMigration(
            planId,
            userId
          );

        return sendJSON(response, 200, {
          success: true,
          result
        });
      }

      return sendJSON(response, 404, {
        success: false,
        error: "Recovery endpoint not found.",
        code: "ROUTE_NOT_FOUND"
      });
    } catch (error) {
      const mapped = mapError(error);

      return sendJSON(
        response,
        mapped.status,
        mapped.body
      );
    }
  }

  return handle;
}
