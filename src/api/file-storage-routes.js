
/*
 * BALABASE FILE STORAGE API
 * Module: Secure Authenticated Project File Endpoints
 * Version: 1.4.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { PERMISSIONS } from "../security/permissions.js";

import {
  BalaBaseFileStorageSecurity
} from "../security/file-storage-security.js";

import {
  MAX_FILE_SIZE
} from "../storage/file-storage.js";

class FileRouteError extends Error {
  constructor(message, status = 400, code = "FILE_API_ERROR") {
    super(message);
    this.name = "FileRouteError";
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

function getSessionCookie(request) {
  const cookies = (request.headers.cookie || "").split(";");

  return cookies
    .map(value => value.trim())
    .find(value =>
      value.startsWith("balabase_session=") ||
      value.startsWith("__Host-balabase_session=")
    );
}

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 128 ||
    value !== value.trim() ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value === "." ||
    value === ".."
  ) {
    throw new FileRouteError(
      `Invalid ${label}.`,
      400,
      "INVALID_IDENTIFIER"
    );
  }

  return value.trim();
}

function decodePathValue(value, label) {
  try {
    return validateId(decodeURIComponent(value), label);
  } catch {
    throw new FileRouteError(
      `Invalid ${label}.`,
      400,
      "INVALID_IDENTIFIER"
    );
  }
}

async function readFileBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > MAX_FILE_SIZE) {
      throw new FileRouteError(
        "File exceeds the 10 MB limit.",
        413,
        "FILE_TOO_LARGE"
      );
    }

    chunks.push(chunk);
  }

  if (size === 0) {
    throw new FileRouteError(
      "File content is required.",
      400,
      "EMPTY_FILE"
    );
  }

  return Buffer.concat(chunks);
}

function getAuthorizationStatus(error) {
  if (
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    error.status <= 599
  ) {
    return error.status;
  }

  const code = String(error.code || "").toUpperCase();

  if (code.includes("NOT_FOUND")) return 404;
  if (code.includes("UNAVAILABLE")) return 503;

  return 403;
}

function throwSecurityError(error) {
  throw new FileRouteError(
    error.message || "File storage access denied.",
    getAuthorizationStatus(error),
    error.code || "FILE_STORAGE_ACCESS_DENIED"
  );
}

async function runSecurity(callback) {
  try {
    return await callback();
  } catch (error) {
    throwSecurityError(error);
  }
}

export function createFileStorageRoutes(options = {}) {
  const fileStorage = options.fileStorage;
  const securityContextAuthenticator =
    options.securityContextAuthenticator;
  const projectAuthorization = options.projectAuthorization;
  const apiKeys = options.apiKeys;
  const quotaStore = options.quotaStore;

  if (
    !fileStorage ||
    !securityContextAuthenticator ||
    typeof securityContextAuthenticator.authenticateSession !== "function" ||
    !projectAuthorization ||
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new TypeError(
      "File storage, security context authenticator and project authorization are required."
    );
  }

  const fileSecurity =
    options.fileSecurity ||
    new BalaBaseFileStorageSecurity({
      projectAuthorization,
      fileStorage
    });

  if (
    typeof fileSecurity.requirePermission !== "function" ||
    typeof fileSecurity.authorizeUpload !== "function" ||
    typeof fileSecurity.authorizeDownload !== "function" ||
    typeof fileSecurity.authorizeDelete !== "function"
  ) {
    throw new TypeError(
      "A valid file storage security service is required."
    );
  }

  return async function fileStorageRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");

      const quotaMatch = url.pathname.match(
        /^\/api\/storage\/projects\/([^/]+)\/quota$/
      );
      const match = url.pathname.match(
        /^\/api\/storage\/projects\/([^/]+)\/files(?:\/([^/]+))?$/
      );
      const isQuotaRequest = Boolean(quotaMatch);

      if (!match && !quotaMatch) {
        sendJSON(response, 404, {
          success: false,
          error: "File storage endpoint not found.",
          code: "ENDPOINT_NOT_FOUND"
        });

        return;
      }

      const projectId = decodePathValue(
        (quotaMatch || match)[1],
        "project ID"
      );

      const fileId = !isQuotaRequest && match[2]
        ? decodePathValue(match[2], "file ID")
        : null;

      const method = request.method;

      if (
        !(
          method === "GET" ||
          (!isQuotaRequest && method === "POST" && !fileId) ||
          (!isQuotaRequest && method === "DELETE" && fileId)
        )
      ) {
        sendJSON(response, 405, {
          success: false,
          error: "Method not allowed.",
          code: "METHOD_NOT_ALLOWED"
        });

        return;
      }

      // AUTHENTICATION: trusted session or scoped project API key.

      const cookie = getSessionCookie(request);
      const authorizationHeader = request.headers.authorization || "";
      const bearerMatch = typeof authorizationHeader === "string"
        ? authorizationHeader.match(/^Bearer ([A-Za-z0-9._~-]+)$/)
        : null;
      let securityContext = null;
      let apiKeyOwnerId = null;

      if (cookie) {
        let token;
        try {
          token = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
        } catch {
          throw new FileRouteError("Invalid authentication cookie.", 401, "UNAUTHENTICATED");
        }
        try {
          securityContext = await securityContextAuthenticator.authenticateSession(token);
        } catch {
          securityContext = null;
        }
        if (!securityContext || typeof securityContext !== "object" || Array.isArray(securityContext)) {
          throw new FileRouteError("Invalid or expired session.", 401, "UNAUTHENTICATED");
        }
      } else if (bearerMatch && apiKeys) {
        const requiredScope = method === "GET" ? "storage:read" : "storage:write";
        const verifiedKey = apiKeys.verify(bearerMatch[1], { projectId, requiredScope });
        if (!verifiedKey) {
          throw new FileRouteError("Invalid, expired, revoked, or insufficient API key.", 401, "INVALID_API_KEY");
        }
        const projectStore = projectAuthorization.projectStore;
        if (!projectStore || typeof projectStore.getProject !== "function") {
          throw new FileRouteError("Project ownership could not be verified.", 503, "PROJECT_LOOKUP_UNAVAILABLE");
        }
        const project = await projectStore.getProject(projectId);
        if (!project || typeof project.owner_user_id !== "string" || !project.owner_user_id) {
          throw new FileRouteError("Project not found.", 404, "PROJECT_NOT_FOUND");
        }
        apiKeys.recordUsage?.({
          keyId: verifiedKey.keyId, projectId, method, route: url.pathname
        });
        apiKeyOwnerId = project.owner_user_id;
      } else {
        throw new FileRouteError("Authentication required.", 401, "UNAUTHENTICATED");
      }

      const authorizeForFile = async (callback) => {
        if (apiKeyOwnerId) return { ownerId: apiKeyOwnerId };
        return runSecurity(callback);
      };

      // Read project storage quota without exposing owner or project identifiers.
      if (isQuotaRequest) {
        if (!quotaStore || typeof quotaStore.getUsage !== "function") {
          throw new FileRouteError("File quota reporting is unavailable.", 503, "FILE_QUOTA_UNAVAILABLE");
        }
        const authorization = await authorizeForFile(() =>
          fileSecurity.requirePermission({
            securityContext,
            projectId,
            permission: PERMISSIONS.RECORD_READ
          })
        );
        const ownerId = validateId(authorization.ownerId, "project owner ID");
        const usage = await quotaStore.getUsage(ownerId, projectId);
        sendJSON(response, 200, {
          success: true,
          quota: {
            usedBytes: usage.usedBytes,
            usedFiles: usage.usedFiles,
            reservedBytes: usage.reservedBytes,
            reservedFiles: usage.reservedFiles,
            maxBytes: usage.maxBytes,
            maxFiles: usage.maxFiles,
            availableBytes: usage.availableBytes,
            availableFiles: usage.availableFiles,
            updatedAt: usage.updatedAt ?? null
          }
        });
        return;
      }

      // UPLOAD

      if (method === "POST") {
        const authorization = await authorizeForFile(() =>
          fileSecurity.authorizeUpload({
            securityContext,
            projectId
          })
        );

        const ownerId = validateId(
          authorization.ownerId,
          "project owner ID"
        );

        const filename = request.headers["x-file-name"];

        if (typeof filename !== "string") {
          throw new FileRouteError(
            "The X-File-Name header is required.",
            400,
            "MISSING_FILENAME"
          );
        }

        const data = await readFileBody(request);

        // Quota reservation happens inside the
        // quota-protected storage engine.

        const file = await fileStorage.upload({
          ownerId,
          projectId,
          filename,
          contentType: request.headers["content-type"],
          data
        });

        sendJSON(response, 201, {
          success: true,
          file
        });

        return;
      }

      // LIST FILES

      if (method === "GET" && !fileId) {
        const authorization = await authorizeForFile(() =>
          fileSecurity.requirePermission({
            securityContext,
            projectId,
            permission: PERMISSIONS.RECORD_READ
          })
        );

        const ownerId = validateId(
          authorization.ownerId,
          "project owner ID"
        );

        const files = await fileStorage.listFiles(
          ownerId,
          projectId
        );

        sendJSON(response, 200, {
          success: true,
          files
        });

        return;
      }

      // DOWNLOAD FILE

      if (method === "GET" && fileId) {
        const authorization = await authorizeForFile(() =>
          fileSecurity.authorizeDownload({
            securityContext,
            projectId,
            fileId
          })
        );

        const ownerId = validateId(
          authorization.ownerId,
          "project owner ID"
        );

        let result;

        try {
          result = await fileStorage.download(
            ownerId,
            projectId,
            fileId
          );
        } catch (error) {
          if (error.code === "ENOENT") {
            throw new FileRouteError(
              "Stored file is unavailable.",
              404,
              "FILE_NOT_FOUND"
            );
          }

          throw error;
        }

        if (!result) {
          throw new FileRouteError(
            "File not found.",
            404,
            "FILE_NOT_FOUND"
          );
        }

        const safeName = result.file.name
          .replace(/["\\\r\n]/g, "_");

        response.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": result.data.length,
          "Content-Disposition":
            `attachment; filename="${safeName}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });

        response.end(result.data);

        return;
      }

      // DELETE FILE

      if (method === "DELETE" && fileId) {
        const authorization = await authorizeForFile(() =>
          fileSecurity.authorizeDelete({
            securityContext,
            projectId,
            fileId
          })
        );

        const ownerId = validateId(
          authorization.ownerId,
          "project owner ID"
        );

        // Quota usage is released only after
        // successful deletion by the storage wrapper.

        const result = await fileStorage.deleteFile(
          ownerId,
          projectId,
          fileId
        );

        if (!result.success) {
          throw new FileRouteError(
            "File not found.",
            404,
            "FILE_NOT_FOUND"
          );
        }

        sendJSON(response, 200, {
          success: true,
          message: "File deleted."
        });

        return;
      }

    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }

      if (error instanceof FileRouteError) {
        sendJSON(response, error.status, {
          success: false,
          error: error.message,
          code: error.code
        });

        return;
      }

      // Preserve quota integration HTTP errors.

      if (
        Number.isInteger(error.status) &&
        error.status >= 400 &&
        error.status <= 599
      ) {
        sendJSON(response, error.status, {
          success: false,
          error: error.message || "File storage request failed.",
          code: error.code || "FILE_STORAGE_REQUEST_FAILED"
        });

        return;
      }

      console.error(
        "BALABASE FILE STORAGE ERROR:",
        error.message
      );

      sendJSON(response, 500, {
        success: false,
        error: "An internal file storage error occurred.",
        code: "INTERNAL_ERROR"
      });
    }
  };
}
