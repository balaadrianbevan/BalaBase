
/*
 * BALABASE FILE STORAGE API
 * Module: Secure Authenticated Project File Endpoints
 * Version: 1.3.0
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
    value.length > 128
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
  const sessionManager = options.sessionManager;
  const projectAuthorization = options.projectAuthorization;

  if (
    !fileStorage ||
    !sessionManager ||
    !projectAuthorization ||
    typeof sessionManager.validateSession !== "function" ||
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new TypeError(
      "File storage, session manager and project authorization are required."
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

      const match = url.pathname.match(
        /^\/api\/storage\/projects\/([^/]+)\/files(?:\/([^/]+))?$/
      );

      if (!match) {
        sendJSON(response, 404, {
          success: false,
          error: "File storage endpoint not found.",
          code: "ENDPOINT_NOT_FOUND"
        });

        return;
      }

      const projectId = decodePathValue(
        match[1],
        "project ID"
      );

      const fileId = match[2]
        ? decodePathValue(match[2], "file ID")
        : null;

      const method = request.method;

      if (
        !(
          method === "GET" ||
          (method === "POST" && !fileId) ||
          (method === "DELETE" && fileId)
        )
      ) {
        sendJSON(response, 405, {
          success: false,
          error: "Method not allowed.",
          code: "METHOD_NOT_ALLOWED"
        });

        return;
      }

      // AUTHENTICATION

      const cookie = getSessionCookie(request);

      if (!cookie) {
        throw new FileRouteError(
          "Authentication required.",
          401,
          "UNAUTHENTICATED"
        );
      }

      let token;

      try {
        token = decodeURIComponent(
          cookie.slice(cookie.indexOf("=") + 1)
        );
      } catch {
        throw new FileRouteError(
          "Invalid authentication cookie.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const identity =
        await sessionManager.validateSession(token);

      if (!identity || !identity.userId) {
        throw new FileRouteError(
          "Invalid or expired session.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const userId = validateId(
        identity.userId,
        "user ID"
      );

      // UPLOAD

      if (method === "POST") {
        const authorization = await runSecurity(() =>
          fileSecurity.authorizeUpload({
            userId,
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

        // The server supplies the quota-protected storage engine.
        // Quota reservation happens before the actual file is saved.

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
        const authorization = await runSecurity(() =>
          fileSecurity.requirePermission({
            userId,
            projectId,
            permission: PERMISSIONS.RECORD_READ
          })
        );

        const ownerId = validateId(
          authorization.ownerId,
          "project owner ID"
        );

        const files = fileStorage.listFiles(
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
        const authorization = await runSecurity(() =>
          fileSecurity.authorizeDownload({
            userId,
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
        const authorization = await runSecurity(() =>
          fileSecurity.authorizeDelete({
            userId,
            projectId,
            fileId
          })
        );

        const ownerId = validateId(
          authorization.ownerId,
          "project owner ID"
        );

        // The quota-protected storage engine releases usage
        // only after a successful file deletion.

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

      // Preserve HTTP status and error code from the quota
      // integration layer instead of incorrectly returning 500.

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
