
/*
 * BALABASE DATABASE SHARD MIGRATION API
 * Module: Secure Authenticated Migration HTTP Routes
 * Version: 1.0.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Trusted session authentication.
 * - Project permission verification.
 * - Deny-by-default authorization.
 * - User and project isolation.
 * - Trusted user identity only.
 * - Persistent migration history.
 * - No user-controlled ownership identifiers.
 * - No automatic shard rerouting.
 * - No source data deletion.
 */

import { PERMISSIONS } from "../security/permissions.js";

const MAX_BODY_SIZE = 16 * 1024;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export class DatabaseShardMigrationApiError extends Error {
  constructor(
    message,
    code = "MIGRATION_API_ERROR",
    status = 500
  ) {
    super(message);
    this.name = "DatabaseShardMigrationApiError";
    this.code = code;
    this.status = status;
  }
}

function sendJSON(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff"
  });

  response.end(JSON.stringify(body));
}

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.trim().length > 128
  ) {
    throw new DatabaseShardMigrationApiError(
      `Invalid ${label}.`,
      "INVALID_INPUT",
      400
    );
  }

  return value.trim();
}

function decodePathValue(value, label) {
  try {
    return validateId(
      decodeURIComponent(value),
      label
    );
  } catch (error) {
    if (error instanceof DatabaseShardMigrationApiError) {
      throw error;
    }

    throw new DatabaseShardMigrationApiError(
      `Invalid ${label}.`,
      "INVALID_INPUT",
      400
    );
  }
}

function readCookie(header, cookieName) {
  if (typeof header !== "string") {
    return null;
  }

  let found = null;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");

    if (separator < 1) {
      continue;
    }

    const name = part.slice(0, separator).trim();

    if (name !== cookieName) {
      continue;
    }

    if (found !== null) {
      throw new DatabaseShardMigrationApiError(
        "Ambiguous session cookie.",
        "INVALID_SESSION",
        401
      );
    }

    try {
      found = decodeURIComponent(
        part.slice(separator + 1).trim()
      );
    } catch {
      throw new DatabaseShardMigrationApiError(
        "Invalid session cookie.",
        "INVALID_SESSION",
        401
      );
    }
  }

  return found;
}

async function readJSON(request) {
  const contentType =
    request.headers?.["content-type"];

  if (
    typeof contentType !== "string" ||
    !contentType.toLowerCase().startsWith(
      "application/json"
    )
  ) {
    throw new DatabaseShardMigrationApiError(
      "Content-Type must be application/json.",
      "UNSUPPORTED_MEDIA_TYPE",
      415
    );
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > MAX_BODY_SIZE) {
      throw new DatabaseShardMigrationApiError(
        "Request body is too large.",
        "BODY_TOO_LARGE",
        413
      );
    }

    chunks.push(chunk);
  }

  try {
    const body = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      throw new Error("Invalid body.");
    }

    return body;
  } catch {
    throw new DatabaseShardMigrationApiError(
      "Invalid JSON request body.",
      "INVALID_JSON",
      400
    );
  }
}

function readPagination(searchParams) {
  const allowed = new Set(["limit", "offset"]);

  for (const key of searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new DatabaseShardMigrationApiError(
        `Unsupported query parameter: ${key}`,
        "INVALID_QUERY",
        400
      );
    }
  }

  const limit = searchParams.has("limit")
    ? Number(searchParams.get("limit"))
    : DEFAULT_PAGE_SIZE;

  const offset = searchParams.has("offset")
    ? Number(searchParams.get("offset"))
    : 0;

  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_PAGE_SIZE
  ) {
    throw new DatabaseShardMigrationApiError(
      "Limit must be between 1 and 100.",
      "INVALID_LIMIT",
      400
    );
  }

  if (
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    throw new DatabaseShardMigrationApiError(
      "Offset must be a non-negative integer.",
      "INVALID_OFFSET",
      400
    );
  }

  return { limit, offset };
}

function mapError(error) {
  const code = error?.code || "MIGRATION_API_ERROR";

  if (
    error?.status === 401 ||
    [
      "INVALID_SESSION",
      "INVALID_SESSION_TOKEN",
      "SESSION_EXPIRED",
      "INVALID_SESSION_IDENTITY",
      "INVALID_SECURITY_CONTEXT",
      "IDENTITY_VERIFICATION_FAILED"
    ].includes(code)
  ) {
    return {
      status: 401,
      body: {
        success: false,
        error: "Authentication required.",
        code
      }
    };
  }

  if (
    error?.status === 403 ||
    [
      "PROJECT_ACCESS_DENIED",
      "PERMISSION_DENIED",
      "MIGRATION_NOT_AUTHORIZED"
    ].includes(code)
  ) {
    return {
      status: 403,
      body: {
        success: false,
        error: "Access denied.",
        code
      }
    };
  }

  if (
    error?.status === 404 ||
    [
      "PROJECT_NOT_FOUND",
      "HISTORY_NOT_FOUND",
      "PLAN_NOT_FOUND"
    ].includes(code)
  ) {
    return {
      status: 404,
      body: {
        success: false,
        error: "Requested migration was not found.",
        code
      }
    };
  }

  if (
    error?.status === 409 ||
    [
      "INVALID_MIGRATION_STATE",
      "MIGRATION_ALREADY_RUNNING",
      "DESTINATION_COMMIT_UNCERTAIN",
      "MIGRATION_EXECUTION_FAILED",
      "PLAN_CANCELLATION_FAILED"
    ].includes(code)
  ) {
    return {
      status: 409,
      body: {
        success: false,
        error: "Migration operation conflict.",
        code
      }
    };
  }

  if (
    error?.status >= 400 &&
    error?.status < 500
  ) {
    return {
      status: error.status,
      body: {
        success: false,
        error: error.message,
        code
      }
    };
  }

  if (
    [
      "SESSION_VERIFICATION_FAILED",
      "SECURITY_CONTEXT_UNAVAILABLE",
      "AUTHORIZATION_FAILED",
      "AUDIT_WRITE_FAILED",
      "HISTORY_CREATE_FAILED",
      "FAILURE_HISTORY_PERSISTENCE_FAILED"
    ].includes(code)
  ) {
    return {
      status: 503,
      body: {
        success: false,
        error: "A required migration or security service is unavailable.",
        code
      }
    };
  }

  return {
    status: 500,
    body: {
      success: false,
      error: "Migration operation failed.",
      code
    }
  };
}

export function createDatabaseShardMigrationApi(
  options = {}
) {
  const {
    migrationIntegration,
    securityContext,
    projectAuthorization,
    auditWriter,
    cookieName = "balabase_session"
  } = options;

  if (
    !migrationIntegration ||
    typeof migrationIntegration.planMigration !== "function" ||
    typeof migrationIntegration.executeMigration !== "function" ||
    typeof migrationIntegration.cancelMigration !== "function" ||
    typeof migrationIntegration.getMigrationHistory !== "function" ||
    typeof migrationIntegration.listProjectHistory !== "function" ||
    typeof migrationIntegration.countProjectHistory !== "function"
  ) {
    throw new DatabaseShardMigrationApiError(
      "A valid migration history integration is required.",
      "MIGRATION_INTEGRATION_REQUIRED"
    );
  }

  if (
    !securityContext ||
    typeof securityContext.authenticateSession !== "function"
  ) {
    throw new DatabaseShardMigrationApiError(
      "A trusted security context is required.",
      "SECURITY_CONTEXT_REQUIRED"
    );
  }

  if (
    !projectAuthorization ||
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new DatabaseShardMigrationApiError(
      "Project authorization is required.",
      "PROJECT_AUTHORIZATION_REQUIRED"
    );
  }

  if (
    !auditWriter ||
    typeof auditWriter.write !== "function"
  ) {
    throw new DatabaseShardMigrationApiError(
      "A persistent migration audit writer is required.",
      "AUDIT_WRITER_REQUIRED"
    );
  }

  if (
    typeof cookieName !== "string" ||
    cookieName.trim() === ""
  ) {
    throw new DatabaseShardMigrationApiError(
      "A valid session cookie name is required.",
      "COOKIE_NAME_REQUIRED"
    );
  }

  async function authenticate(request) {
    const token = readCookie(
      request.headers?.cookie,
      cookieName
    );

    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 256
    ) {
      throw new DatabaseShardMigrationApiError(
        "Authentication required.",
        "INVALID_SESSION",
        401
      );
    }

    try {
      const context =
        await securityContext.authenticateSession(token);

      if (!context || typeof context !== "object") {
        throw new Error("Invalid security context.");
      }

      return context;
    } catch (error) {
      if (
        error instanceof DatabaseShardMigrationApiError
      ) {
        throw error;
      }

      if (error?.status === 401) {
        throw new DatabaseShardMigrationApiError(
          "Authentication required.",
          error.code || "INVALID_SESSION",
          401
        );
      }

      throw new DatabaseShardMigrationApiError(
        "Session verification is unavailable.",
        "SESSION_VERIFICATION_FAILED",
        503
      );
    }
  }

  async function authorize(
    context,
    projectId,
    permission
  ) {
    let result;

    try {
      result =
        await projectAuthorization.requireAccess({
          securityContext: context,
          projectId,
          permission
        });
    } catch (error) {
      if (error?.code === "PROJECT_NOT_FOUND") {
        throw new DatabaseShardMigrationApiError(
          "Project not found.",
          "PROJECT_NOT_FOUND",
          404
        );
      }

      if (
        error?.code === "PERMISSION_DENIED" ||
        error?.code === "PROJECT_ACCESS_DENIED"
      ) {
        throw new DatabaseShardMigrationApiError(
          "Project access denied.",
          "PROJECT_ACCESS_DENIED",
          403
        );
      }

      throw new DatabaseShardMigrationApiError(
        "Project authorization is unavailable.",
        "AUTHORIZATION_FAILED",
        503
      );
    }

    if (
      !result ||
      result.authorized !== true ||
      typeof result.userId !== "string" ||
      result.projectId !== projectId
    ) {
      throw new DatabaseShardMigrationApiError(
        "Project access denied.",
        "PROJECT_ACCESS_DENIED",
        403
      );
    }

    return {
      userId: validateId(result.userId, "authenticated user ID"),
      projectId
    };
  }

  async function writeAudit({
    eventType,
    access,
    planId = null,
    permission,
    decision,
    outcome,
    errorCode = null
  }) {
    try {
      await auditWriter.write({
        eventType,
        actorUserId: access.userId,
        projectId: access.projectId,
        resourceId: planId,
        permission,
        decision,
        outcome,
        errorCode,
        metadata: {
          source: "database-shard-migration-api",
          recordedAt: new Date().toISOString()
        }
      });
    } catch {
      throw new DatabaseShardMigrationApiError(
        "Migration audit recording failed.",
        "AUDIT_WRITE_FAILED",
        503
      );
    }
  }

  async function handle(request, response) {
    try {
      if (!["GET", "POST"].includes(request.method)) {
        response.setHeader("Allow", "GET, POST");

        return sendJSON(response, 405, {
          success: false,
          error: "Method not allowed.",
          code: "METHOD_NOT_ALLOWED"
        });
      }

      let url;

      try {
        url = new URL(
          request.url,
          "http://balabase.local"
        );
      } catch {
        throw new DatabaseShardMigrationApiError(
          "Invalid request URL.",
          "INVALID_INPUT",
          400
        );
      }

      const match = url.pathname.match(
        /^\/api\/database\/projects\/([^/]+)\/migrations(?:\/([^/]+))?(?:\/(execute|cancel))?\/?$/
      );

      if (!match) {
        return sendJSON(response, 404, {
          success: false,
          error: "Migration endpoint not found.",
          code: "ROUTE_NOT_FOUND"
        });
      }

      const projectId = decodePathValue(
        match[1],
        "project ID"
      );

      const planId = match[2]
        ? decodePathValue(match[2], "plan ID")
        : null;

      const action = match[3] || null;

      const context = await authenticate(request);

      // LIST PROJECT MIGRATION HISTORY
      if (
        request.method === "GET" &&
        planId === null &&
        action === null
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_READ
        );

        const pagination = readPagination(
          url.searchParams
        );

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_HISTORY_LIST",
          access,
          permission: PERMISSIONS.PROJECT_READ,
          decision: "ALLOW",
          outcome: "REQUESTED"
        });

        const records =
          await migrationIntegration.listProjectHistory(
            access.userId,
            projectId,
            pagination
          );

        const total =
          migrationIntegration.countProjectHistory(
            access.userId,
            projectId
          );

        return sendJSON(response, 200, {
          success: true,
          projectId,
          pagination,
          total,
          count: records.length,
          records
        });
      }

      // CREATE A MIGRATION PLAN
      if (
        request.method === "POST" &&
        planId === null &&
        action === null
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_UPDATE
        );

        const body = await readJSON(request);

        const allowedFields = new Set([
          "destinationShardId"
        ]);

        for (const key of Object.keys(body)) {
          if (!allowedFields.has(key)) {
            throw new DatabaseShardMigrationApiError(
              `Unsupported migration field: ${key}`,
              "INVALID_INPUT",
              400
            );
          }
        }

        const destinationShardId = validateId(
          body.destinationShardId,
          "destination shard ID"
        );

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_PLAN",
          access,
          permission: PERMISSIONS.PROJECT_UPDATE,
          decision: "ALLOW",
          outcome: "REQUESTED"
        });

        const result =
          await migrationIntegration.planMigration({
            userId: access.userId,
            projectId,
            destinationShardId
          });

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_PLAN",
          access,
          planId: result.plan.planId,
          permission: PERMISSIONS.PROJECT_UPDATE,
          decision: "ALLOW",
          outcome: "SUCCESS"
        });

        return sendJSON(response, 201, {
          success: true,
          plan: result.plan,
          history: result.history
        });
      }

      // RETRIEVE ONE MIGRATION HISTORY RECORD
      if (
        request.method === "GET" &&
        planId !== null &&
        action === null
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_READ
        );

        const history =
          migrationIntegration.getMigrationHistory(
            planId,
            access.userId
          );

        if (history.projectId !== projectId) {
          throw new DatabaseShardMigrationApiError(
            "Migration history was not found.",
            "HISTORY_NOT_FOUND",
            404
          );
        }

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_HISTORY_READ",
          access,
          planId,
          permission: PERMISSIONS.PROJECT_READ,
          decision: "ALLOW",
          outcome: "SUCCESS"
        });

        return sendJSON(response, 200, {
          success: true,
          history
        });
      }

      // EXECUTE A PREVIOUSLY PLANNED MIGRATION
      if (
        request.method === "POST" &&
        planId !== null &&
        action === "execute"
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_UPDATE
        );

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_EXECUTE",
          access,
          planId,
          permission: PERMISSIONS.PROJECT_UPDATE,
          decision: "ALLOW",
          outcome: "REQUESTED"
        });

        try {
          const result =
            await migrationIntegration.executeMigration(
              planId,
              access.userId
            );

          if (result.history.projectId !== projectId) {
            throw new DatabaseShardMigrationApiError(
              "Migration project ownership mismatch.",
              "PROJECT_MISMATCH",
              403
            );
          }

          await writeAudit({
            eventType: "DATABASE_SHARD_MIGRATION_EXECUTE",
            access,
            planId,
            permission: PERMISSIONS.PROJECT_UPDATE,
            decision: "ALLOW",
            outcome: "SUCCESS"
          });

          return sendJSON(response, 200, {
            success: true,
            result: result.result,
            history: result.history
          });
        } catch (error) {
          await writeAudit({
            eventType: "DATABASE_SHARD_MIGRATION_EXECUTE",
            access,
            planId,
            permission: PERMISSIONS.PROJECT_UPDATE,
            decision: "ALLOW",
            outcome: "FAILED",
            errorCode: error.code || "MIGRATION_EXECUTION_FAILED"
          });

          throw error;
        }
      }

      // CANCEL A MIGRATION THAT HAS NOT STARTED
      if (
        request.method === "POST" &&
        planId !== null &&
        action === "cancel"
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_UPDATE
        );

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_CANCEL",
          access,
          planId,
          permission: PERMISSIONS.PROJECT_UPDATE,
          decision: "ALLOW",
          outcome: "REQUESTED"
        });

        const result =
          migrationIntegration.cancelMigration(
            planId,
            access.userId
          );

        if (result.history.projectId !== projectId) {
          throw new DatabaseShardMigrationApiError(
            "Migration project ownership mismatch.",
            "PROJECT_MISMATCH",
            403
          );
        }

        await writeAudit({
          eventType: "DATABASE_SHARD_MIGRATION_CANCEL",
          access,
          planId,
          permission: PERMISSIONS.PROJECT_UPDATE,
          decision: "ALLOW",
          outcome: "SUCCESS"
        });

        return sendJSON(response, 200, {
          success: true,
          result
        });
      }

      response.setHeader("Allow", "GET, POST");

      return sendJSON(response, 405, {
        success: false,
        error: "Method not allowed for this migration endpoint.",
        code: "METHOD_NOT_ALLOWED"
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
