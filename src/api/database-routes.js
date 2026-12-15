
/*
 * BALABASE DATABASE API ROUTES
 * Module: Authenticated and Authorized Database HTTP Endpoints
 * Version: 1.1.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Security:
 * - Validated server sessions
 * - Trusted project membership
 * - Role-based permissions
 * - Request body limits
 */

import { PERMISSIONS } from "../security/permissions.js";

const MAX_BODY_SIZE = 64 * 1024;

export class DatabaseRouteError extends Error {
  constructor(
    message,
    status = 400,
    code = "DATABASE_API_ERROR"
  ) {
    super(message);
    this.name = "DatabaseRouteError";
    this.status = status;
    this.code = code;
  }
}

function sendJSON(response, status, data) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });

  response.end(JSON.stringify(data));
}

async function readJSON(request) {
  const contentType = request.headers["content-type"];

  if (
    typeof contentType !== "string" ||
    !contentType.toLowerCase().startsWith("application/json")
  ) {
    throw new DatabaseRouteError(
      "Content-Type must be application/json.",
      415,
      "UNSUPPORTED_MEDIA_TYPE"
    );
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > MAX_BODY_SIZE) {
      throw new DatabaseRouteError(
        "Request body is too large.",
        413,
        "BODY_TOO_LARGE"
      );
    }

    chunks.push(chunk);
  }

  let body;

  try {
    body = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );
  } catch {
    throw new DatabaseRouteError(
      "Invalid JSON request body.",
      400,
      "INVALID_JSON"
    );
  }

  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw new DatabaseRouteError(
      "Request body must be a JSON object.",
      400,
      "INVALID_BODY"
    );
  }

  return body;
}

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > 128
  ) {
    throw new DatabaseRouteError(
      `Invalid ${label}.`,
      400,
      "INVALID_IDENTIFIER"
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
    if (error instanceof DatabaseRouteError) {
      throw error;
    }

    throw new DatabaseRouteError(
      `Invalid ${label}.`,
      400,
      "INVALID_IDENTIFIER"
    );
  }
}

function getSessionCookie(request) {
  const cookieHeader = request.headers.cookie || "";

  const cookies = cookieHeader
    .split(";")
    .map(part => part.trim());

  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");

    if (separator < 0) continue;

    const name = cookie.slice(0, separator);
    const value = cookie.slice(separator + 1);

    if (
      name === "balabase_session" ||
      name === "__Host-balabase_session"
    ) {
      if (!value) return null;

      try {
        return decodeURIComponent(value);
      } catch {
        throw new DatabaseRouteError(
          "Invalid authentication cookie.",
          401,
          "UNAUTHENTICATED"
        );
      }
    }
  }

  return null;
}

function getQueryOptions(searchParams) {
  const allowed = new Set([
    "search",
    "limit",
    "sortField",
    "sortDirection"
  ]);

  for (const key of searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new DatabaseRouteError(
        `Unsupported query parameter: ${key}`,
        400,
        "INVALID_QUERY"
      );
    }
  }

  const options = {};

  if (searchParams.has("search")) {
    options.search = searchParams.get("search");
  }

  if (searchParams.has("limit")) {
    const limit = Number(searchParams.get("limit"));

    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new DatabaseRouteError(
        "Limit must be between 1 and 100.",
        400,
        "INVALID_LIMIT"
      );
    }

    options.limit = limit;
  }

  if (searchParams.has("sortField")) {
    options.sort = {
      field: searchParams.get("sortField"),
      direction: searchParams.get("sortDirection") || "asc"
    };

    if (
      !options.sort.field ||
      !["asc", "desc"].includes(options.sort.direction)
    ) {
      throw new DatabaseRouteError(
        "Invalid sorting options.",
        400,
        "INVALID_SORT"
      );
    }
  } else if (searchParams.has("sortDirection")) {
    throw new DatabaseRouteError(
      "sortField is required with sortDirection.",
      400,
      "INVALID_SORT"
    );
  }

  return options;
}

function getRequiredPermission(method, collectionId, recordId, pathname) {
  if (!collectionId) {
    if (method === "GET") {
      return PERMISSIONS.COLLECTION_READ;
    }

    if (method === "POST") {
      return PERMISSIONS.COLLECTION_CREATE;
    }

    return null;
  }

  if (collectionId && !recordId) {
    if (
      pathname.endsWith("/records") &&
      method === "GET"
    ) {
      return PERMISSIONS.RECORD_READ;
    }

    if (
      pathname.endsWith("/records") &&
      method === "POST"
    ) {
      return PERMISSIONS.RECORD_CREATE;
    }

    if (method === "GET") {
      return PERMISSIONS.COLLECTION_READ;
    }

    if (method === "DELETE") {
      return PERMISSIONS.COLLECTION_DELETE;
    }

    return null;
  }

  if (recordId) {
    if (method === "GET") {
      return PERMISSIONS.RECORD_READ;
    }

    if (method === "PATCH") {
      return PERMISSIONS.RECORD_UPDATE;
    }

    if (method === "DELETE") {
      return PERMISSIONS.RECORD_DELETE;
    }
  }

  return null;
}

function authorizationErrorStatus(error) {
  switch (error.code) {
    case "PROJECT_NOT_FOUND":
      return 404;

    case "PROJECT_LOOKUP_FAILED":
    case "MEMBERSHIP_LOOKUP_FAILED":
      return 503;

    case "INVALID_USER_ID":
    case "INVALID_PROJECT_ID":
    case "INVALID_PERMISSION":
      return 400;

    case "PROJECT_ACCESS_DENIED":
    case "PERMISSION_DENIED":
    case "INVALID_MEMBERSHIP":
    case "PERMISSION_CHECK_FAILED":
      return 403;

    default:
      return 403;
  }
}

export function createDatabaseRoutes(options = {}) {
  const database = options.database;
  const sessionManager = options.sessionManager;
  const projectAuthorization = options.projectAuthorization;

  if (!database || !sessionManager || !projectAuthorization) {
    throw new TypeError(
      "Database, session manager and project authorization are required."
    );
  }

  if (
    typeof sessionManager.validateSession !== "function"
  ) {
    throw new TypeError(
      "A valid session manager is required."
    );
  }

  if (
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new TypeError(
      "A valid project authorization service is required."
    );
  }

  return async function databaseRoutes(request, response) {
    try {
      const url = new URL(
        request.url,
        "http://localhost"
      );

      const method = request.method;
      const pathname = url.pathname;

      const match = pathname.match(
        /^\/api\/database\/projects\/([^/]+)\/collections(?:\/([^/]+))?(?:\/records(?:\/([^/]+))?)?$/
      );

      if (!match) {
        sendJSON(response, 404, {
          success: false,
          error: "Database endpoint not found.",
          code: "ENDPOINT_NOT_FOUND"
        });

        return;
      }

      const projectId = decodePathValue(
        match[1],
        "project ID"
      );

      const collectionId = match[2]
        ? decodePathValue(match[2], "collection ID")
        : null;

      const recordId = match[3]
        ? decodePathValue(match[3], "record ID")
        : null;

      // Authenticate every database request.
      const token = getSessionCookie(request);

      if (!token) {
        throw new DatabaseRouteError(
          "Authentication required.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const identity =
        await sessionManager.validateSession(token);

      if (!identity || !identity.userId) {
        throw new DatabaseRouteError(
          "Invalid or expired session.",
          401,
          "UNAUTHENTICATED"
        );
      }

      // The user ID comes only from the validated session.
      const userId = validateId(
        identity.userId,
        "user ID"
      );

      // Determine the exact permission needed.
      const permission = getRequiredPermission(
        method,
        collectionId,
        recordId,
        pathname
      );

      if (!permission) {
        sendJSON(response, 405, {
          success: false,
          error: "Method not allowed.",
          code: "METHOD_NOT_ALLOWED"
        });

        return;
      }

      // Enforce trusted project ownership and membership.
      await projectAuthorization.requireAccess({
        userId,
        projectId,
        permission
      });

      // Collection listing.
      if (!collectionId) {
        if (method === "GET") {
          const collections =
            await database.listCollections(
              userId,
              projectId
            );

          sendJSON(response, 200, {
            success: true,
            collections
          });

          return;
        }

        if (method === "POST") {
          const body = await readJSON(request);

          const collection =
            await database.createCollection(
              userId,
              projectId,
              body
            );

          sendJSON(response, 201, {
            success: true,
            collection
          });

          return;
        }
      }

      // Individual collection operations.
      if (collectionId && !recordId) {
        if (
          method === "GET" &&
          !pathname.endsWith("/records")
        ) {
          const collection =
            await database.getCollection(
              userId,
              projectId,
              collectionId
            );

          sendJSON(response, 200, {
            success: true,
            collection
          });

          return;
        }

        if (
          method === "DELETE" &&
          !pathname.endsWith("/records")
        ) {
          await database.deleteCollection(
            userId,
            projectId,
            collectionId
          );

          sendJSON(response, 200, {
            success: true,
            message: "Collection deleted."
          });

          return;
        }
      }

      // Record listing and creation.
      if (
        collectionId &&
        !recordId &&
        pathname.endsWith("/records")
      ) {
        if (method === "GET") {
          const query = getQueryOptions(
            url.searchParams
          );

          const records =
            await database.listRecords(
              userId,
              projectId,
              collectionId,
              query
            );

          sendJSON(response, 200, {
            success: true,
            records
          });

          return;
        }

        if (method === "POST") {
          const body = await readJSON(request);

          const record =
            await database.createRecord(
              userId,
              projectId,
              collectionId,
              body
            );

          sendJSON(response, 201, {
            success: true,
            record
          });

          return;
        }
      }

      // Individual record operations.
      if (collectionId && recordId) {
        if (method === "GET") {
          const record =
            await database.getRecord(
              userId,
              projectId,
              collectionId,
              recordId
            );

          sendJSON(response, 200, {
            success: true,
            record
          });

          return;
        }

        if (method === "PATCH") {
          const body = await readJSON(request);

          const record =
            await database.updateRecord(
              userId,
              projectId,
              collectionId,
              recordId,
              body
            );

          sendJSON(response, 200, {
            success: true,
            record
          });

          return;
        }

        if (method === "DELETE") {
          await database.deleteRecord(
            userId,
            projectId,
            collectionId,
            recordId
          );

          sendJSON(response, 200, {
            success: true,
            message: "Record deleted."
          });

          return;
        }
      }

      sendJSON(response, 405, {
        success: false,
        error: "Method not allowed.",
        code: "METHOD_NOT_ALLOWED"
      });

    } catch (error) {
      if (error instanceof DatabaseRouteError) {
        sendJSON(response, error.status, {
          success: false,
          error: error.message,
          code: error.code
        });

        return;
      }

      if (error.name === "ProjectAuthorizationError") {
        const status = authorizationErrorStatus(error);

        sendJSON(response, status, {
          success: false,
          error: status === 503
            ? "Project authorization service is unavailable."
            : status === 404
              ? "Project not found."
              : "Project access denied.",
          code: error.code || "PROJECT_ACCESS_DENIED"
        });

        return;
      }

      if (error.name === "PermissionError") {
        sendJSON(response, 403, {
          success: false,
          error: "Project access denied.",
          code: "PERMISSION_DENIED"
        });

        return;
      }

      // Do not expose internal database errors to clients.
      sendJSON(response, 500, {
        success: false,
        error: "An internal database error occurred.",
        code: "INTERNAL_DATABASE_ERROR"
      });
    }
  };
}
