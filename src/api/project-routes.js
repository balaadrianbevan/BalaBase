
/*
 * BALABASE PROJECT MANAGEMENT API
 * Module: Project Creation, Retrieval, Updates and Deletion
 * Version: 1.0.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { PERMISSIONS } from "../security/permissions.js";

const MAX_BODY_SIZE = 16 * 1024;

export class ProjectRouteError extends Error {
  constructor(message, status = 400, code = "PROJECT_API_ERROR") {
    super(message);
    this.name = "ProjectRouteError";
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
  const cookieHeader = request.headers.cookie || "";

  return cookieHeader
    .split(";")
    .map(part => part.trim())
    .find(part =>
      part.startsWith("balabase_session=") ||
      part.startsWith("__Host-balabase_session=")
    );
}

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > 128 ||
    value.includes("/")
  ) {
    throw new ProjectRouteError(
      `Invalid ${label}.`,
      400,
      "INVALID_IDENTIFIER"
    );
  }

  return value.trim();
}

async function readJSON(request) {
  const contentType = request.headers["content-type"] || "";

  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ProjectRouteError(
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
      throw new ProjectRouteError(
        "Request body is too large.",
        413,
        "BODY_TOO_LARGE"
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
    throw new ProjectRouteError(
      "Invalid JSON request body.",
      400,
      "INVALID_JSON"
    );
  }
}

function decodeProjectId(value) {
  try {
    return validateId(
      decodeURIComponent(value),
      "project ID"
    );
  } catch (error) {
    if (error instanceof ProjectRouteError) {
      throw error;
    }

    throw new ProjectRouteError(
      "Invalid project ID.",
      400,
      "INVALID_PROJECT_ID"
    );
  }
}

function authorizationStatus(error) {
  const code = String(error.code || "").toUpperCase();

  if (code.includes("NOT_FOUND")) return 404;
  if (code.includes("UNAVAILABLE")) return 503;

  return 403;
}

export function createProjectRoutes(options = {}) {
  const projectStore = options.projectStore;
  const sessionManager = options.sessionManager;
  const projectAuthorization = options.projectAuthorization;

  if (
    !projectStore ||
    typeof projectStore.createProject !== "function" ||
    typeof projectStore.listProjectsForMember !== "function" ||
    typeof projectStore.getProject !== "function" ||
    typeof projectStore.updateProjectName !== "function" ||
    typeof projectStore.deleteProject !== "function"
  ) {
    throw new TypeError("A valid project store is required.");
  }

  if (
    !sessionManager ||
    typeof sessionManager.validateSession !== "function"
  ) {
    throw new TypeError("A valid session manager is required.");
  }

  if (
    !projectAuthorization ||
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new TypeError(
      "A valid project authorization service is required."
    );
  }

  return async function projectRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");
      const method = request.method;

      if (
        url.pathname !== "/api/projects" &&
        !url.pathname.startsWith("/api/projects/")
      ) {
        throw new ProjectRouteError(
          "Project endpoint not found.",
          404,
          "ENDPOINT_NOT_FOUND"
        );
      }

      const cookie = getSessionCookie(request);

      if (!cookie) {
        throw new ProjectRouteError(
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
        throw new ProjectRouteError(
          "Invalid authentication cookie.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const identity = await sessionManager.validateSession(token);

      if (!identity || !identity.userId) {
        throw new ProjectRouteError(
          "Invalid or expired session.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const userId = validateId(identity.userId, "user ID");

      // GET /api/projects
      if (url.pathname === "/api/projects" && method === "GET") {
        const projects = projectStore.listProjectsForMember(userId);

        sendJSON(response, 200, {
          success: true,
          projects
        });
        return;
      }

      // POST /api/projects
      if (url.pathname === "/api/projects" && method === "POST") {
        const body = await readJSON(request);

        if (Object.keys(body).some(key => key !== "name")) {
          throw new ProjectRouteError(
            "Only the project name may be supplied.",
            400,
            "INVALID_PROJECT_FIELDS"
          );
        }

        const project = projectStore.createProject({
          name: body.name,
          ownerUserId: userId
        });

        sendJSON(response, 201, {
          success: true,
          project
        });
        return;
      }

      const match = url.pathname.match(
        /^\/api\/projects\/([^/]+)$/
      );

      if (!match) {
        throw new ProjectRouteError(
          "Project endpoint not found.",
          404,
          "ENDPOINT_NOT_FOUND"
        );
      }

      const projectId = decodeProjectId(match[1]);

      // GET, PATCH and DELETE /api/projects/:projectId
      if (method === "GET") {
        await projectAuthorization.requireAccess({
          userId,
          projectId,
          permission: PERMISSIONS.PROJECT_READ
        });

        const project = projectStore.getProject(projectId);

        if (!project) {
          throw new ProjectRouteError(
            "Project not found.",
            404,
            "PROJECT_NOT_FOUND"
          );
        }

        sendJSON(response, 200, {
          success: true,
          project
        });
        return;
      }

      if (method === "PATCH") {
        await projectAuthorization.requireAccess({
          userId,
          projectId,
          permission: PERMISSIONS.PROJECT_UPDATE
        });

        const body = await readJSON(request);

        if (
          Object.keys(body).length !== 1 ||
          !Object.hasOwn(body, "name")
        ) {
          throw new ProjectRouteError(
            "Supply only the new project name.",
            400,
            "INVALID_PROJECT_FIELDS"
          );
        }

        const project = projectStore.updateProjectName(
          projectId,
          userId,
          body.name
        );

        sendJSON(response, 200, {
          success: true,
          project
        });
        return;
      }

      if (method === "DELETE") {
        await projectAuthorization.requireAccess({
          userId,
          projectId,
          permission: PERMISSIONS.PROJECT_DELETE
        });

        const result = projectStore.deleteProject(
          projectId,
          userId
        );

        sendJSON(response, 200, {
          success: true,
          message: "Project deleted successfully.",
          result
        });
        return;
      }

      throw new ProjectRouteError(
        "Method not allowed.",
        405,
        "METHOD_NOT_ALLOWED"
      );

    } catch (error) {
      if (error instanceof ProjectRouteError) {
        sendJSON(response, error.status, {
          success: false,
          error: error.message,
          code: error.code
        });
        return;
      }

      if (error.name === "ProjectAuthorizationError") {
        const status = authorizationStatus(error);

        sendJSON(response, status, {
          success: false,
          error: status === 403
            ? "You do not have permission to access this project."
            : "Project access could not be completed.",
          code: error.code || "PROJECT_ACCESS_DENIED"
        });
        return;
      }

      if (error.name === "ProjectStoreError") {
        const code = error.code || "PROJECT_STORE_ERROR";
        const status = code.includes("NOT_FOUND") ? 404 :
          code.includes("ACCESS_DENIED") ? 403 :
          code.includes("INVALID") ? 400 : 500;

        sendJSON(response, status, {
          success: false,
          error: status === 500
            ? "The project operation could not be completed."
            : error.message,
          code
        });
        return;
      }

      sendJSON(response, 500, {
        success: false,
        error: "An internal project error occurred.",
        code: "INTERNAL_PROJECT_ERROR"
      });
    }
  };
}
