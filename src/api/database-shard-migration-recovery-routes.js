
/*
 * BALABASE DATABASE SHARD MIGRATION RECOVERY API
 * Module: Secure Authenticated Recovery Routes
 * Version: 1.4.0
 * Updated: 17 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Trusted session authentication.
 * - Registered project permissions.
 * - Deny-by-default authorization.
 * - Tenant and project isolation.
 * - Authenticated authorization-denial auditing.
 * - Mandatory pre-operation audit.
 * - Successful and failed outcome auditing.
 * - Visible audit failure reporting.
 * - No automatic migration retries.
 * - No source deletion or shard rerouting.
 * - Read-only recovery assessment endpoint.
 */

import { PERMISSIONS } from "../security/permissions.js";
import {
  getTrustedUserId
} from "../security/security-context.js";

export class DatabaseShardMigrationRecoveryRoutesError
  extends Error {
  constructor(
    message,
    code = "RECOVERY_API_ERROR",
    status = 500
  ) {
    super(message);
    this.name =
      "DatabaseShardMigrationRecoveryRoutesError";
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
    throw new DatabaseShardMigrationRecoveryRoutesError(
      `Invalid ${label}.`,
      "INVALID_INPUT",
      400
    );
  }

  return value.trim();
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
      throw new DatabaseShardMigrationRecoveryRoutesError(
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
      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Invalid session cookie.",
        "INVALID_SESSION",
        401
      );
    }
  }

  return found;
}

function mapError(error) {
  const code = error?.code || "RECOVERY_API_ERROR";

  let mapped;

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
    mapped = {
      status: 401,
      body: {
        success: false,
        error: "Authentication required.",
        code
      }
    };
  } else if (
    [
      "PROJECT_ACCESS_DENIED",
      "PERMISSION_DENIED",
      "RECOVERY_NOT_AUTHORIZED"
    ].includes(code)
  ) {
    mapped = {
      status: 403,
      body: {
        success: false,
        error: "Access denied.",
        code
      }
    };
  } else if (
    [
      "PROJECT_NOT_FOUND",
      "HISTORY_NOT_FOUND"
    ].includes(code)
  ) {
    mapped = {
      status: 404,
      body: {
        success: false,
        error: "Requested resource not found.",
        code
      }
    };
  } else if (
    [
      "NOT_RECOVERABLE",
      "HISTORY_CHANGED",
      "RECOVERY_ALREADY_RUNNING",
      "RECOVERY_NOT_ELIGIBLE",
      "RECOVERY_CLAIM_ACTIVE"
    ].includes(code)
  ) {
    mapped = {
      status: 409,
      body: {
        success: false,
        error: "Recovery conflict.",
        code
      }
    };
  } else if (
    [
      "INVALID_INPUT",
      "INVALID_PROJECT_ID",
      "INVALID_PERMISSION"
    ].includes(code)
  ) {
    mapped = {
      status: 400,
      body: {
        success: false,
        error: "Invalid request.",
        code
      }
    };
  } else if (
    [
      "SESSION_VERIFICATION_FAILED",
      "SECURITY_CONTEXT_UNAVAILABLE",
      "PROJECT_LOOKUP_FAILED",
      "MEMBERSHIP_LOOKUP_FAILED",
      "PERMISSION_CHECK_FAILED",
      "AUTHORIZATION_FAILED",
      "AUDIT_WRITE_FAILED",
      "RECOVERY_SUCCEEDED_AUDIT_FAILED",
      "RECOVERY_CLAIM_RELEASE_FAILED"
    ].includes(code)
  ) {
    mapped = {
      status: 503,
      body: {
        success: false,
        error: "A required security service is unavailable.",
        code
      }
    };
  } else {
    mapped = {
      status: 500,
      body: {
        success: false,
        error: "Migration recovery operation failed.",
        code
      }
    };
  }

  if (error?.auditRecorded === false) {
    mapped.body.auditWarning =
      "The security event could not be recorded.";

    mapped.body.auditRecorded = false;
  }

  return mapped;
}

export function createDatabaseShardMigrationRecoveryRoutes(
  options = {}
) {
  const {
    recoveryManager,
    recoveryAssessmentService,
    securityContext,
    projectAuthorization,
    auditWriter,
    onAuditFailure = null,
    cookieName = "balabase_session"
  } = options;

  if (
    !recoveryManager ||
    typeof recoveryManager.inspectMigration !== "function" ||
    typeof recoveryManager.reconcileMigration !== "function" ||
    typeof recoveryManager.listRecoverableMigrations !== "function" ||
    !recoveryManager.historyStore ||
    typeof recoveryManager.historyStore.getByPlanId !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A valid recovery manager is required.",
      "RECOVERY_MANAGER_REQUIRED"
    );
  }

  if (
    !recoveryAssessmentService ||
    typeof recoveryAssessmentService.assess !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A valid recovery assessment service is required.",
      "RECOVERY_ASSESSMENT_SERVICE_REQUIRED"
    );
  }

  if (
    !securityContext ||
    typeof securityContext.authenticateSession !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A trusted BalaBase security context is required.",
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
    !auditWriter ||
    typeof auditWriter.write !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A persistent recovery audit writer is required.",
      "AUDIT_WRITER_REQUIRED"
    );
  }

  if (
    onAuditFailure !== null &&
    typeof onAuditFailure !== "function"
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "Audit failure reporter must be a function.",
      "INVALID_AUDIT_FAILURE_REPORTER"
    );
  }

  if (
    typeof cookieName !== "string" ||
    cookieName.trim() === ""
  ) {
    throw new DatabaseShardMigrationRecoveryRoutesError(
      "A valid session cookie name is required.",
      "COOKIE_NAME_REQUIRED"
    );
  }

  async function reportAuditFailure(details, error) {
    if (!onAuditFailure) {
      return false;
    }

    try {
      await onAuditFailure({
        ...details,
        errorCode: error?.code || "AUDIT_WRITE_FAILED",
        occurredAt: new Date().toISOString()
      });

      return true;
    } catch {
      return false;
    }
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
      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Authentication required.",
        "INVALID_SESSION",
        401
      );
    }

    try {
      const context =
        await securityContext.authenticateSession(token);

      if (!context || typeof context !== "object") {
        throw new Error("Invalid context.");
      }

      return context;
    } catch (error) {
      if (
        error instanceof
        DatabaseShardMigrationRecoveryRoutesError
      ) {
        throw error;
      }

      if (error?.status === 401) {
        throw new DatabaseShardMigrationRecoveryRoutesError(
          "Authentication required.",
          error.code || "INVALID_SESSION",
          401
        );
      }

      throw new DatabaseShardMigrationRecoveryRoutesError(
        "Session verification is unavailable.",
        "SESSION_VERIFICATION_FAILED",
        503
      );
    }
  }

  async function writeAudit({
    eventType,
    actorUserId,
    projectId,
    planId,
    permission,
    decision,
    outcome,
    errorCode
  }) {
    return auditWriter.write({
      eventType,
      actorUserId,
      projectId,
      resourceId: planId,
      permission,
      decision,
      outcome,
      errorCode: errorCode || null,
      metadata: {
        source: "database-shard-migration-recovery-api",
        recordedAt: new Date().toISOString()
      }
    });
  }

  function isAuthorizationDenial(error) {
    return [
      "PROJECT_ACCESS_DENIED",
      "PERMISSION_DENIED",
      "RECOVERY_NOT_AUTHORIZED"
    ].includes(error?.code);
  }

  async function authorize(
    context,
    projectId,
    permission,
    resourceId
  ) {
    try {
      const result =
        await projectAuthorization.requireAccess({
          securityContext: context,
          projectId,
          permission
        });

      if (
        !result ||
        result.authorized !== true ||
        typeof result.userId !== "string" ||
        result.projectId !== projectId
      ) {
        throw new DatabaseShardMigrationRecoveryRoutesError(
          "Project access denied.",
          "PROJECT_ACCESS_DENIED",
          403
        );
      }

      const trustedUserId = getTrustedUserId(context);

      if (
        !trustedUserId ||
        trustedUserId !== result.userId
      ) {
        throw new DatabaseShardMigrationRecoveryRoutesError(
          "Trusted identity verification failed.",
          "IDENTITY_VERIFICATION_FAILED",
          401
        );
      }

      return result;

    } catch (error) {
      if (isAuthorizationDenial(error)) {
        const actorUserId = getTrustedUserId(context);

        if (actorUserId) {
          let auditRecorded = true;

          try {
            await writeAudit({
              eventType:
                "DATABASE_SHARD_MIGRATION_RECOVERY_DENIED",
              actorUserId,
              projectId,
              planId: resourceId || "project-recovery",
              permission,
              decision: "DENIED",
              outcome: "DENIED",
              errorCode: error.code
            });
          } catch (auditError) {
            auditRecorded = false;

            await reportAuditFailure({
              eventType:
                "DATABASE_SHARD_MIGRATION_RECOVERY_DENIED",
              actorUserId,
              projectId,
              resourceId: resourceId || "project-recovery"
            }, auditError);
          }

          if (!auditRecorded) {
            error.auditRecorded = false;
          }
        }
      }

      throw error;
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
        throw new DatabaseShardMigrationRecoveryRoutesError(
          "Invalid request URL.",
          "INVALID_INPUT",
          400
        );
      }

      const match = url.pathname.match(
        /^\/api\/database\/projects\/([^/]+)\/migration-recovery(?:\/([^/]+))?(?:\/([^/]+))?\/?$/
      );

      if (!match) {
        return sendJSON(response, 404, {
          success: false,
          error: "Recovery endpoint not found.",
          code: "ROUTE_NOT_FOUND"
        });
      }

      let projectId;
      let action;
      let planId;

      try {
        projectId = validateId(
          decodeURIComponent(match[1]),
          "project ID"
        );

        action = match[2] || null;

        planId = match[3]
          ? validateId(
              decodeURIComponent(match[3]),
              "plan ID"
            )
          : null;
      } catch (error) {
        if (error instanceof URIError) {
          throw new DatabaseShardMigrationRecoveryRoutesError(
            "Malformed URL identifier.",
            "INVALID_INPUT",
            400
          );
        }

        throw error;
      }

      const context = await authenticate(request);

      /*
       * LIST RECOVERABLE MIGRATIONS
       */

      if (
        request.method === "GET" &&
        action === null &&
        planId === null
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_READ,
          "project-recovery"
        );

        const records =
          await recoveryManager.listRecoverableMigrations(
            access.userId,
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
       * INSPECT MIGRATION
       */

      if (
        request.method === "GET" &&
        action === "inspect" &&
        planId
      ) {
        const access = await authorize(
          context,
          projectId,
          PERMISSIONS.PROJECT_READ,
          planId
        );

        const history =
          recoveryManager.historyStore.getByPlanId(
            planId,
            access.userId
          );

        if (
          !history ||
          history.projectId !== projectId
        ) {
          throw new DatabaseShardMigrationRecoveryRoutesError(
            "Migration not found.",
            "HISTORY_NOT_FOUND",
            404
          );
        }

        const result =
          await recoveryManager.inspectMigration(
            planId,
            access.userId
          );

        return sendJSON(response, 200, {
          success: true,
          result
        });
      }

      /*
       * READ-ONLY RECOVERY ASSESSMENT
       *
       * POST:
       * /api/database/projects/:projectId/
       * migration-recovery/assess/:planId
       *
       * This endpoint does not execute or resume
       * a migration. It only inspects evidence.
       */

      if (
        request.method === "POST" &&
        action === "assess" &&
        planId
      ) {
        const permission = PERMISSIONS.PROJECT_READ;

        const access = await authorize(
          context,
          projectId,
          permission,
          planId
        );

        const history =
          recoveryManager.historyStore.getByPlanId(
            planId,
            access.userId
          );

        if (
          !history ||
          history.projectId !== projectId
        ) {
          throw new DatabaseShardMigrationRecoveryRoutesError(
            "Migration not found.",
            "HISTORY_NOT_FOUND",
            404
          );
        }

        /*
         * STEP 1:
         * Mandatory pre-assessment audit.
         * Assessment is blocked if this audit fails.
         */

        try {
          await writeAudit({
            eventType:
              "DATABASE_SHARD_MIGRATION_ASSESSMENT_REQUESTED",
            actorUserId: access.userId,
            projectId,
            planId,
            permission,
            decision: "AUTHORIZED",
            outcome: "REQUESTED"
          });
        } catch (auditError) {
          await reportAuditFailure({
            eventType:
              "DATABASE_SHARD_MIGRATION_ASSESSMENT_REQUESTED",
            actorUserId: access.userId,
            projectId,
            resourceId: planId
          }, auditError);

          throw new DatabaseShardMigrationRecoveryRoutesError(
            "Assessment audit recording failed.",
            "AUDIT_WRITE_FAILED",
            503
          );
        }

        /*
         * STEP 2:
         * Perform read-only assessment.
         *
         * The trusted authenticated user is also
         * the assessment actor.
         */

        let result;

        try {
          result = await recoveryAssessmentService.assess({
            planId,
            userId: access.userId,
            projectId,
            actorId: access.userId
          });
        } catch (assessmentError) {
          /*
           * STEP 3:
           * Record failed assessment.
           * Preserve the original error.
           */

          try {
            await writeAudit({
              eventType:
                "DATABASE_SHARD_MIGRATION_ASSESSMENT_FAILED",
              actorUserId: access.userId,
              projectId,
              planId,
              permission,
              decision: "AUTHORIZED",
              outcome: "FAILED",
              errorCode:
                assessmentError?.code ||
                "ASSESSMENT_FAILED"
            });
          } catch (auditError) {
            await reportAuditFailure({
              eventType:
                "DATABASE_SHARD_MIGRATION_ASSESSMENT_FAILED",
              actorUserId: access.userId,
              projectId,
              resourceId: planId
            }, auditError);

            assessmentError.auditRecorded = false;
          }

          throw assessmentError;
        }

        /*
         * STEP 4:
         * Record successful assessment outcome.
         */

        let outcomeAuditRecorded = true;

        try {
          await writeAudit({
            eventType:
              "DATABASE_SHARD_MIGRATION_ASSESSMENT_COMPLETED",
            actorUserId: access.userId,
            projectId,
            planId,
            permission,
            decision: "AUTHORIZED",
            outcome: result.outcome
          });
        } catch (auditError) {
          outcomeAuditRecorded = false;

          await reportAuditFailure({
            eventType:
              "DATABASE_SHARD_MIGRATION_ASSESSMENT_COMPLETED",
            actorUserId: access.userId,
            projectId,
            resourceId: planId
          }, auditError);
        }

        return sendJSON(response, 200, {
          success: true,
          result,
          outcomeAuditRecorded,
          auditWarning: outcomeAuditRecorded
            ? null
            : "Assessment completed, but its final API audit event could not be recorded."
        });
      }

      /*
       * RECONCILE MIGRATION
       */

      if (
        request.method === "POST" &&
        action === "reconcile" &&
        planId
      ) {
        const permission = PERMISSIONS.PROJECT_UPDATE;

        const access = await authorize(
          context,
          projectId,
          permission,
          planId
        );

        const history =
          recoveryManager.historyStore.getByPlanId(
            planId,
            access.userId
          );

        if (
          !history ||
          history.projectId !== projectId
        ) {
          throw new DatabaseShardMigrationRecoveryRoutesError(
            "Migration not found.",
            "HISTORY_NOT_FOUND",
            404
          );
        }

        /*
         * STEP 1:
         * Mandatory authorization audit.
         */

        try {
          await writeAudit({
            eventType:
              "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
            actorUserId: access.userId,
            projectId,
            planId,
            permission,
            decision: "AUTHORIZED",
            outcome: "REQUESTED"
          });
        } catch (auditError) {
          await reportAuditFailure({
            eventType:
              "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
            actorUserId: access.userId,
            projectId,
            resourceId: planId
          }, auditError);

          throw new DatabaseShardMigrationRecoveryRoutesError(
            "Recovery audit recording failed.",
            "AUDIT_WRITE_FAILED",
            503
          );
        }

        /*
         * STEP 2:
         * Execute the existing recovery manager.
         * No automatic retries are performed.
         */

        let result;

        try {
          result =
            await recoveryManager.reconcileMigration(
              planId,
              access.userId
            );
        } catch (recoveryError) {
          /*
           * STEP 3:
           * Record failed recovery.
           */

          try {
            await writeAudit({
              eventType:
                "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED",
              actorUserId: access.userId,
              projectId,
              planId,
              permission,
              decision: "AUTHORIZED",
              outcome: "FAILED",
              errorCode:
                recoveryError?.code ||
                "RECOVERY_OPERATION_FAILED"
            });
          } catch (auditError) {
            await reportAuditFailure({
              eventType:
                "DATABASE_SHARD_MIGRATION_RECOVERY_FAILED",
              actorUserId: access.userId,
              projectId,
              resourceId: planId
            }, auditError);

            recoveryError.auditRecorded = false;
          }

          throw recoveryError;
        }

        /*
         * STEP 4:
         * Record successful recovery.
         */

        let outcomeAuditRecorded = true;

        try {
          await writeAudit({
            eventType:
              "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED",
            actorUserId: access.userId,
            projectId,
            planId,
            permission,
            decision: "AUTHORIZED",
            outcome: "SUCCEEDED"
          });
        } catch (auditError) {
          outcomeAuditRecorded = false;

          await reportAuditFailure({
            eventType:
              "DATABASE_SHARD_MIGRATION_RECOVERY_SUCCEEDED",
            actorUserId: access.userId,
            projectId,
            resourceId: planId
          }, auditError);
        }

        return sendJSON(response, 200, {
          success: true,
          result,
          outcomeAuditRecorded,
          auditWarning: outcomeAuditRecorded
            ? null
            : "Recovery completed, but its final audit event could not be recorded."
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
