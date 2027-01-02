
/*
 * BALABASE DATABASE API ROUTES
 * Module: Database HTTP Endpoints and Project Authorization
 * Version: 1.3.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { PERMISSIONS } from "../security/permissions.js";
import { validateJsonDataContract } from "../contracts/json-data-contract.js";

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

function decodePathValue(value, label) {
  try {
    return validateId(decodeURIComponent(value), label);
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

  return cookieHeader
    .split(";")
    .map(part => part.trim())
    .find(part =>
      part.startsWith("balabase_session=") ||
      part.startsWith("__Host-balabase_session=")
    );
}

function getQueryOptions(searchParams) {
  const allowed = new Set([
    "search",
    "limit",
    "sortField",
    "sortDirection"
  ]);

  const seen = new Set();
  for (const key of searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new DatabaseRouteError(
        `Unsupported query parameter: ${key}`,
        400,
        "INVALID_QUERY"
      );
    }
    if (seen.has(key)) {
      throw new DatabaseRouteError(
        `Duplicate query parameter: ${key}`,
        400,
        "INVALID_QUERY"
      );
    }
    seen.add(key);
  }

  const options = {};

  if (searchParams.has("search")) {
    options.search = searchParams.get("search");
    if (options.search.length > 256) {
      throw new DatabaseRouteError(
        "Search text must not exceed 256 characters.",
        400,
        "INVALID_SEARCH"
      );
    }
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

async function validateRecordContract(dataContractStore, projectId, contractId, data) {
  if (!contractId) return;
  if (!dataContractStore || typeof dataContractStore.getContract !== "function") {
    throw new DatabaseRouteError("Data contract enforcement is unavailable.", 503, "CONTRACT_REGISTRY_UNAVAILABLE");
  }
  const contract = dataContractStore.getContract(projectId, contractId);
  if (!contract) throw new DatabaseRouteError("Data contract not found in this project.", 404, "CONTRACT_NOT_FOUND");
  if (contract.status !== "active") throw new DatabaseRouteError("Archived data contracts cannot validate writes.", 409, "CONTRACT_ARCHIVED");
  const result = validateJsonDataContract(data, contract.schema);
  if (!result.valid) throw new DatabaseRouteError("Record data does not satisfy the selected data contract.", 422, "DATA_CONTRACT_VALIDATION_FAILED");
}

function validateContractId(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 ||
      value.split("").some(character => {
        const code = character.charCodeAt(0);
        return character === "/" || character === "\\" || code < 32 || code === 127;
      })) {
    throw new DatabaseRouteError("Invalid data contract ID.", 400, "INVALID_IDENTIFIER");
  }
  return value.trim();
}
function getWriteContractId(searchParams) {
  const values = searchParams.getAll("contractId");
  if (values.length > 1 || [...searchParams.keys()].some(key => key !== "contractId")) throw new DatabaseRouteError("Only one contractId query parameter is supported for record writes.", 400, "INVALID_QUERY");
  if (values.length === 0) return null;
  return validateContractId(values[0]);
}
function getRequiredPermission(method, collectionId, recordId, pathname) {
  if (!collectionId) {
    if (method === "GET") return PERMISSIONS.COLLECTION_READ;
    if (method === "POST") return PERMISSIONS.COLLECTION_CREATE;
    return null;
  }

  if (!recordId && !pathname.endsWith("/records")) {
    if (method === "GET") return PERMISSIONS.COLLECTION_READ;
    if (method === "DELETE") return PERMISSIONS.COLLECTION_DELETE;
    return null;
  }

  if (collectionId && !recordId) {
    if (method === "GET") return PERMISSIONS.RECORD_READ;
    if (method === "POST") return PERMISSIONS.RECORD_CREATE;
    return null;
  }

  if (recordId) {
    if (method === "GET") return PERMISSIONS.RECORD_READ;
    if (method === "PATCH") return PERMISSIONS.RECORD_UPDATE;
    if (method === "DELETE") return PERMISSIONS.RECORD_DELETE;
  }

  return null;
}

function getAuthorizationErrorStatus(error) {
  const code = String(error.code || "").toUpperCase();

  if (
    code.includes("NOT_FOUND") ||
    code.includes("PROJECT_NOT_FOUND")
  ) {
    return 404;
  }

  if (
    code.includes("UNAVAILABLE") ||
    code.includes("SERVICE_UNAVAILABLE")
  ) {
    return 503;
  }

  return 403;
}

export function createDatabaseRoutes(options = {}) {
  const database = options.database;
  const securityContextAuthenticator =
    options.securityContextAuthenticator;
  const projectAuthorization = options.projectAuthorization;
  const apiKeys = options.apiKeys;
  const dataContractStore = options.dataContractStore || null;

  if (
    !database ||
    !securityContextAuthenticator ||
    !projectAuthorization
  ) {
    throw new TypeError(
      "Database, trusted security-context authenticator and project authorization are required."
    );
  }

  if (
    typeof securityContextAuthenticator.authenticateSession !== "function"
  ) {
    throw new TypeError(
      "A valid trusted security-context authenticator is required."
    );
  }

  if (typeof projectAuthorization.requireAccess !== "function") {
    throw new TypeError(
      "A valid project authorization service is required."
    );
  }

  return async function databaseRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");
      const method = request.method;

      const transactionMatch = url.pathname.match(
        /^\/api\/database\/projects\/([^/]+)\/transactions$/
      );
      const match = transactionMatch
        ? [transactionMatch[0], transactionMatch[1], null, null]
        : url.pathname.match(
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

      // 1. Authenticate with a trusted session or a scoped project API key.
      const cookie = getSessionCookie(request);
      const authorizationHeader = request.headers.authorization || "";
      const bearerMatch = typeof authorizationHeader === "string"
        ? authorizationHeader.match(/^Bearer ([A-Za-z0-9._~-]+)$/)
        : null;
      const projectId = decodePathValue(match[1], "project ID");
      let securityContext = null;
      let apiKeyAccess = null;

      if (cookie) {
        let token;
        try {
          token = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
        } catch {
          throw new DatabaseRouteError("Invalid authentication cookie.", 401, "UNAUTHENTICATED");
        }
        try {
          securityContext = await securityContextAuthenticator.authenticateSession(token);
        } catch (error) {
          const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599
            ? error.status : 401;
          throw new DatabaseRouteError(
            status === 503 ? "Session verification is temporarily unavailable." : "Invalid or expired session.",
            status,
            status === 503 ? "SESSION_VERIFICATION_UNAVAILABLE" : "UNAUTHENTICATED"
          );
        }
        if (!securityContext || typeof securityContext !== "object") {
          throw new DatabaseRouteError("Invalid or expired session.", 401, "UNAUTHENTICATED");
        }
      } else if (bearerMatch && apiKeys) {
        // Required scope is checked after the route permission is derived below.
      } else {
        throw new DatabaseRouteError("Authentication required.", 401, "UNAUTHENTICATED");
      }

      const collectionId = match[2]
        ? decodePathValue(match[2], "collection ID")
        : null;
      const recordId = match[3]
        ? decodePathValue(match[3], "record ID")
        : null;

      // 2. Determine the required permission.
      if (transactionMatch && method !== "POST") {
        sendJSON(response, 405, { success: false, error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" });
        return;
      }
      const permission = transactionMatch
        ? PERMISSIONS.RECORD_BATCH_WRITE
        : getRequiredPermission(method, collectionId, recordId, url.pathname);

      if (!permission) {
        sendJSON(response, 405, {
          success: false,
          error: "Method not allowed.",
          code: "METHOD_NOT_ALLOWED"
        });
        return;
      }

      // 3. Verify project membership and permissions.
      let access;
      if (securityContext) {
        access = await projectAuthorization.requireAccess({
          securityContext,
          projectId,
          permission
        });
      } else {
        const requiredScope = permission.endsWith(":read")
          ? "database:read"
          : "database:write";
        const verifiedKey = apiKeys.verify(bearerMatch[1], {
          projectId,
          requiredScope
        });
        if (!verifiedKey) {
          throw new DatabaseRouteError("Invalid, expired, revoked, or insufficient API key.", 401, "INVALID_API_KEY");
        }
        apiKeyAccess = verifiedKey;
        const projectStore = projectAuthorization.projectStore;
        if (!projectStore || typeof projectStore.getProject !== "function") {
          throw new DatabaseRouteError("Project ownership could not be verified.", 503, "PROJECT_LOOKUP_UNAVAILABLE");
        }
        const project = await projectStore.getProject(projectId);
        if (!project || typeof project.owner_user_id !== "string" || !project.owner_user_id) {
          throw new DatabaseRouteError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }
        access = { authorized: true, ownerId: project.owner_user_id, projectId };
      }

      if (
        !access ||
        access.authorized !== true ||
        typeof access.ownerId !== "string"
      ) {
        throw new DatabaseRouteError(
          "Project access could not be verified.",
          403,
          "PROJECT_ACCESS_DENIED"
        );
      }

      // Use the trusted project owner's ID for storage.
      // Never accept this ID from the HTTP request.
      const storageOwnerId = validateId(access.ownerId, "project owner ID");
      if (apiKeyAccess) {
        apiKeys.recordUsage?.({
          keyId: apiKeyAccess.keyId, projectId, method, route: url.pathname
        });
      }

      // 4. Atomic record batch endpoint.
      if (transactionMatch) {
        const body = await readJSON(request);
        if (!body || typeof body !== "object" || Array.isArray(body) ||
            Object.keys(body).some(key => key !== "operations") ||
            !Array.isArray(body.operations) || body.operations.length < 1 || body.operations.length > 50) {
          throw new DatabaseRouteError("Provide between 1 and 50 database operations.", 400, "INVALID_TRANSACTION_OPERATIONS");
        }
        const operations = body.operations.map(operation => {
          if (!operation || typeof operation !== "object" || Array.isArray(operation) ||
              !["create", "update", "delete"].includes(operation.type)) {
            throw new DatabaseRouteError("Each operation must be create, update, or delete.", 400, "INVALID_TRANSACTION_OPERATION");
          }
          const required = operation.type === "create"
            ? ["type", "collectionId", "data"]
            : operation.type === "update"
              ? ["type", "collectionId", "recordId", "data"]
              : ["type", "collectionId", "recordId"];
          const allowed = operation.type === "delete" ? required : [...required, "contractId"];
          if (Object.keys(operation).some(key => !allowed.includes(key)) ||
              required.some(key => !Object.prototype.hasOwnProperty.call(operation, key))) {
            throw new DatabaseRouteError("Transaction operation fields are invalid.", 400, "INVALID_TRANSACTION_OPERATION");
          }
          if (operation.contractId !== undefined) operation.contractId = validateContractId(operation.contractId);
          validateId(operation.collectionId, "collection ID");
          if (operation.type !== "create") validateId(operation.recordId, "record ID");
          if (operation.type !== "delete" &&
              (!operation.data || typeof operation.data !== "object" || Array.isArray(operation.data))) {
            throw new DatabaseRouteError("Record data must be a JSON object.", 400, "INVALID_TRANSACTION_DATA");
          }
          return operation;
        });
        if (!database.writeCoordinator || !database.storage ||
            typeof database.storage.runWriteOperation !== "function" ||
            typeof database.runWriteTransaction !== "function") {
          throw new DatabaseRouteError("Atomic transactions are unavailable for this storage adapter.", 503, "TRANSACTIONS_UNAVAILABLE");
        }
        const results = await database.runWriteTransaction(async () => {
          const committedResults = [];
          for (const operation of operations) {
            const collection = await database.getCollection(storageOwnerId, projectId, operation.collectionId);
            if (!collection) throw new DatabaseRouteError("A transaction collection does not exist.", 404, "COLLECTION_NOT_FOUND");
            if (operation.type === "create") {
              database.validateRecord(collection, operation.data);
              await validateRecordContract(dataContractStore, projectId, operation.contractId, operation.data);
              committedResults.push(await database.storage.createRecord(storageOwnerId, projectId, operation.collectionId, operation.data));
              continue;
            }
            const existing = await database.getRecord(storageOwnerId, projectId, operation.collectionId, operation.recordId);
            if (!existing) throw new DatabaseRouteError("A transaction record does not exist.", 404, "RECORD_NOT_FOUND");
            if (operation.type === "update") {
              database.validateRecord(collection, operation.data);
              await validateRecordContract(dataContractStore, projectId, operation.contractId, operation.data);
              committedResults.push(await database.storage.updateRecord(storageOwnerId, projectId, operation.collectionId, operation.recordId, operation.data));
            } else {
              committedResults.push(await database.storage.deleteRecord(storageOwnerId, projectId, operation.collectionId, operation.recordId));
            }
          }
          return committedResults;
        });
        sendJSON(response, 200, { success: true, atomic: true, count: results.length, results });
        return;
      }

      // 5. Handle collection endpoints.
      if (!collectionId) {
        if (method === "GET") {
          const collections = await database.listCollections(
            storageOwnerId,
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
            storageOwnerId,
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

      // 5. Handle individual collection endpoints.
      if (
        collectionId &&
        !recordId &&
        !url.pathname.endsWith("/records")
      ) {
        if (method === "GET") {
          const collection = await database.getCollection(
            storageOwnerId,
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
            storageOwnerId,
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

      // 6. Handle collection records.
      if (collectionId && recordId === null) {
        if (method === "GET" && url.pathname.endsWith("/records")) {
          const query = getQueryOptions(url.searchParams);
          const records = await database.listRecords(
            storageOwnerId,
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

        if (method === "POST" && url.pathname.endsWith("/records")) {
          const contractId = getWriteContractId(url.searchParams);
          const body = await readJSON(request);
          await validateRecordContract(dataContractStore, projectId, contractId, body);
          const record = await database.createRecord(
            storageOwnerId,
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

      // 7. Handle individual records.
      if (collectionId && recordId) {
        if (method === "GET") {
          const record = await database.getRecord(
            storageOwnerId,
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
          const contractId = getWriteContractId(url.searchParams);
          const body = await readJSON(request);
          await validateRecordContract(dataContractStore, projectId, contractId, body);
          const record = await database.updateRecord(
            storageOwnerId,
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
            storageOwnerId,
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
        const status = getAuthorizationErrorStatus(error);

        sendJSON(response, status, {
          success: false,
          error: status === 403
            ? "You do not have permission to access this project."
            : "Project access could not be completed.",
          code: error.code || "PROJECT_ACCESS_DENIED"
        });
        return;
      }

      if (error.name === "PermissionError") {
        sendJSON(response, 403, {
          success: false,
          error: "You do not have permission to perform this operation.",
          code: error.code || "PERMISSION_DENIED"
        });
        return;
      }

      // Do not expose internal database errors.
      sendJSON(response, 500, {
        success: false,
        error: "An internal database error occurred.",
        code: "INTERNAL_DATABASE_ERROR"
      });
    }
  };
}
