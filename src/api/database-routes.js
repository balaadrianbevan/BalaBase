
/*
 * BALABASE DATABASE API ROUTES
 * Module: Database HTTP Endpoints
 * Version: 1.1.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const MAX_BODY_SIZE = 64 * 1024;

export class DatabaseRouteError extends Error {
  constructor(message, status = 400, code = "DATABASE_API_ERROR") {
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

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new DatabaseRouteError(
      "Invalid JSON request body.",
      400,
      "INVALID_JSON"
    );
  }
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

  return value;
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

    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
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

export function createDatabaseRoutes(options = {}) {
  const database = options.database;
  const sessionManager = options.sessionManager;

  if (!database || !sessionManager) {
    throw new TypeError(
      "Database and session manager are required."
    );
  }

  if (typeof sessionManager.validateSession !== "function") {
    throw new TypeError(
      "A valid session manager is required."
    );
  }

  return async function databaseRoutes(request, response) {
    try {
      const url = new URL(
        request.url,
        "http://localhost"
      );

      const method = request.method;

      const match = url.pathname.match(
        /^\/api\/database\/projects\/([^/]+)\/collections(?:\/([^/]+))?(?:\/records(?:\/([^/]+))?)?$/
      );

      if (!match) {
        sendJSON(response, 404, {
          success: false,
          error: "Database endpoint not found."
        });

        return;
      }

      // Authenticate every database request.
      const cookieHeader = request.headers.cookie || "";

      const cookie = cookieHeader
        .split(";")
        .map(part => part.trim())
        .find(part =>
          part.startsWith("balabase_session=") ||
          part.startsWith("__Host-balabase_session=")
        );

      if (!cookie) {
        throw new DatabaseRouteError(
          "Authentication required.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const token = decodeURIComponent(
        cookie.slice(cookie.indexOf("=") + 1)
      );

      const identity = await sessionManager.validateSession(token);

      if (!identity || !identity.userId) {
        throw new DatabaseRouteError(
          "Invalid or expired session.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const userId = validateId(identity.userId, "user ID");

      const projectId = validateId(
        decodeURIComponent(match[1]),
        "project ID"
      );

      const collectionId = match[2]
        ? validateId(
            decodeURIComponent(match[2]),
            "collection ID"
          )
        : null;

      const recordId = match[3]
        ? validateId(
            decodeURIComponent(match[3]),
            "record ID"
          )
        : null;

      // Collections
      if (!collectionId) {
        if (method === "GET") {
          const collections = await database.listCollections(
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

          const collection = await database.createCollection(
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

      // Individual collection
      // IMPORTANT: Do not match the /records endpoint here.
      if (
        collectionId &&
        !recordId &&
        !url.pathname.endsWith("/records")
      ) {
        if (method === "GET") {
          const collection = await database.getCollection(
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

        if (method === "DELETE") {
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

      // Records
      if (collectionId && recordId === null) {
        if (
          method === "GET" &&
          url.pathname.endsWith("/records")
        ) {
          const query = getQueryOptions(url.searchParams);

          const records = await database.listRecords(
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

        if (
          method === "POST" &&
          url.pathname.endsWith("/records")
        ) {
          const body = await readJSON(request);

          const record = await database.createRecord(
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

      // Individual records
      if (collectionId && recordId) {
        if (method === "GET") {
          const record = await database.getRecord(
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

          const record = await database.updateRecord(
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
        error: "Method not allowed."
      });

    } catch (error) {
      const status = Number.isInteger(error.status)
        ? error.status
        : error.name === "PermissionError"
          ? 403
          : 400;

      sendJSON(response, status, {
        success: false,
        error: error.message || "Database request failed.",
        code: error.code || "DATABASE_API_ERROR"
      });
    }
  };
}
