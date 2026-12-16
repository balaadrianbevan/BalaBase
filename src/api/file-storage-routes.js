
/*
 * BALABASE FILE STORAGE API
 * Module: Secure Project File Endpoints
 * Version: 1.1.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  MAX_FILE_SIZE
} from "../storage/file-storage.js";

import {
  BalaBaseFileStorageSecurity,
  FileStorageSecurityError
} from "../security/file-storage-security.js";

import {
  PERMISSIONS
} from "../security/permissions.js";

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
    return validateId(
      decodeURIComponent(value),
      label
    );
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
  const code = String(error.code || "").toUpperCase();

  if (code.includes("NOT_FOUND")) return 404;
  if (code.includes("UNAVAILABLE")) return 503;

  return 403;
}

async function secureOperation(callback) {
  try {
    return await callback();
  } catch (error) {
    if (
      error instanceof FileStorageSecurityError
    ) {
      throw new FileRouteError(
        error.message,
        error.status,
        error.code
      );
    }

    throw new FileRouteError(
      error.message || "Project access denied.",
      getAuthorizationStatus(error),
      error.code || "PROJECT_ACCESS_DENIED"
    );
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

  return async function fileStorageRoutes(request, response) {
    try {
      const url = new URL(
        request.url,
        "http://localhost"
      );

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

      // FILE UPLOAD

      if (method === "POST") {
        const access = await secureOperation(() =>
          fileSecurity.authorizeUpload({
            userId,
            projectId
          })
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

        const file = await fileStorage.upload({
          ownerId: validateId(
            access.ownerId,
            "project owner ID"
          ),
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

      // FILE LISTING

      if (method === "GET" && !fileId) {
        const access = await secureOperation(() =>
          fileSecurity.requirePermission({
            userId,
            projectId,
            permission: PERMISSIONS.RECORD_READ
          })
        );

        const files = fileStorage.listFiles(
          validateId(access.ownerId, "project owner ID"),
          projectId
        );

        sendJSON(response, 200, {
          success: true,
          files
        });

        return;
      }

      // FILE DOWNLOAD

      if (method === "GET" && fileId) {
        const access = await secureOperation(() =>
          fileSecurity.authorizeDownload({
            userId,
            projectId,
            fileId
          })
        );

        let result;

        try {
          result = await fileStorage.download(
            access.ownerId,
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

      // FILE DELETION

      if (method === "DELETE" && fileId) {
        const access = await secureOperation(() =>
          fileSecurity.authorizeDelete({
            userId,
            projectId,
            fileId
          })
        );

        const result = await fileStorage.deleteFile(
          access.ownerId,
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
