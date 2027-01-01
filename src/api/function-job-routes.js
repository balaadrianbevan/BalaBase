/*
 * BALABASE FUNCTION JOB API
 * Authenticated project-scoped job submission and inspection.
 * This API queues metadata only; it does not execute user-supplied code.
 * FOR THE GLORY OF YAHUAH
 */
import { PERMISSIONS } from "../security/permissions.js";

const MAX_BODY_BYTES = 16 * 1024;
const FUNCTION_NAME = /^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/;

function sendJSON(response, status, data, extraHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  response.end(JSON.stringify(data));
}

function sessionToken(request) {
  const cookies = String(request.headers.cookie || "").split(";");
  const entry = cookies.map(value => value.trim()).find(value =>
    value.startsWith("balabase_session=") ||
    value.startsWith("__Host-balabase_session=")
  );
  if (!entry) return null;
  try { return decodeURIComponent(entry.slice(entry.indexOf("=") + 1)); }
  catch { return null; }
}

function functionJobsPath(pathname) {
  const match = pathname.match(/^\/api\/functions\/projects\/([^/]+)\/jobs(?:\/([^/]+))?$/);
  if (!match) return null;
  try {
    const projectId = decodeURIComponent(match[1]);
    const jobId = match[2] ? decodeURIComponent(match[2]) : null;
    for (const value of [projectId, jobId].filter(Boolean)) {
      if (!value || value.trim() !== value || value.length > 128 ||
          value.includes("/") || value.includes(String.fromCharCode(92)) || value.includes(String.fromCharCode(0))) return null;
    }
    return { projectId, jobId };
  } catch { return null; }
}

async function readBody(request) {
  const contentType = request.headers["content-type"];
  const mediaType = typeof contentType === "string"
    ? contentType.split(";", 1)[0].trim().toLowerCase()
    : "";
  if (mediaType !== "application/json") {
    const error = new Error("Content-Type must be application/json.");
    error.status = 415; error.code = "UNSUPPORTED_MEDIA_TYPE"; throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.status = 413; error.code = "BODY_TOO_LARGE"; throw error;
    }
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch {
    const error = new Error("Invalid JSON request body.");
    error.status = 400; error.code = "INVALID_JSON"; throw error;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    const error = new Error("A JSON object is required.");
    error.status = 400; error.code = "INVALID_JSON"; throw error;
  }
  return body;
}

export function createFunctionJobRoutes({
  queue, securityContextAuthenticator, projectAuthorization, allowedOrigin, apiKeys,
  availableFunctions = null
} = {}) {
  if (!queue || typeof queue.enqueue !== "function" ||
      typeof queue.listProject !== "function" || typeof queue.get !== "function" ||
      !securityContextAuthenticator ||
      typeof securityContextAuthenticator.authenticateSession !== "function" ||
      !projectAuthorization || typeof projectAuthorization.requireAccess !== "function") {
    throw new TypeError("Function job queue, trusted session authenticator and project authorization are required.");
  }

  return async function functionJobRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");
      const route = functionJobsPath(url.pathname);
      if (!route) {
        sendJSON(response, 404, { success: false, error: "Function job endpoint not found.", code: "ENDPOINT_NOT_FOUND" });
        return;
      }
      const { projectId, jobId } = route;
      if (!["GET", "POST"].includes(request.method) || (jobId && request.method !== "GET")) {
        sendJSON(response, 405, { success: false, error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }, { Allow: "GET, POST" });
        return;
      }
      if (request.method === "POST" &&
          (typeof allowedOrigin !== "string" || !allowedOrigin ||
           request.headers.origin !== allowedOrigin)) {
        sendJSON(response, 403, { success: false, error: "Request origin is not allowed.", code: "ORIGIN_NOT_ALLOWED" });
        return;
      }
      const permission = request.method === "POST"
        ? PERMISSIONS.FUNCTION_INVOKE
        : PERMISSIONS.FUNCTION_READ;
      const requiredScope = request.method === "POST"
        ? "functions:invoke"
        : "functions:read";
      const token = sessionToken(request);
      const authorizationHeader = request.headers.authorization || "";
      const bearerMatch = typeof authorizationHeader === "string"
        ? /^Bearer ([A-Za-z0-9._~-]+)$/.exec(authorizationHeader)
        : null;
      let securityContext = null;
      let apiKeyAccess = null;
      if (token) {
        try { securityContext = await securityContextAuthenticator.authenticateSession(token); }
        catch (error) {
          const unavailable = error?.status === 503;
          sendJSON(response, unavailable ? 503 : 401, {
            success: false,
            error: unavailable ? "Authentication is temporarily unavailable." : "Invalid or expired session.",
            code: unavailable ? "AUTHENTICATION_UNAVAILABLE" : "UNAUTHENTICATED"
          });
          return;
        }
        if (!securityContext || typeof securityContext !== "object") {
          sendJSON(response, 401, { success: false, error: "Invalid or expired session.", code: "UNAUTHENTICATED" });
          return;
        }
      } else if (bearerMatch && apiKeys) {
        const verified = apiKeys.verify(bearerMatch[1], { projectId, requiredScope });
        if (!verified) {
          sendJSON(response, 401, { success: false, error: "Invalid, expired, revoked, or insufficient API key.", code: "INVALID_API_KEY" });
          return;
        }
        const projectStore = projectAuthorization.projectStore;
        if (!projectStore || typeof projectStore.getProject !== "function") {
          sendJSON(response, 503, { success: false, error: "Project ownership could not be verified.", code: "PROJECT_LOOKUP_UNAVAILABLE" });
          return;
        }
        const project = await projectStore.getProject(projectId);
        if (!project || typeof project.owner_user_id !== "string" || !project.owner_user_id) {
          sendJSON(response, 404, { success: false, error: "Project not found.", code: "PROJECT_NOT_FOUND" });
          return;
        }
        apiKeyAccess = { ...verified, ownerId: project.owner_user_id };
      } else {
        sendJSON(response, 401, { success: false, error: "Authentication required.", code: "UNAUTHENTICATED" });
        return;
      }
      let access;
      if (securityContext) {
        try {
          access = await projectAuthorization.requireAccess({ securityContext, projectId, permission });
        } catch {
          sendJSON(response, 403, { success: false, error: "Function access is not authorized.", code: "FUNCTION_ACCESS_DENIED" });
          return;
        }
        if (access?.authorized !== true || typeof access.userId !== "string" || !access.userId) {
          sendJSON(response, 403, { success: false, error: "Function access could not be verified.", code: "FUNCTION_ACCESS_DENIED" });
          return;
        }
      } else {
        access = { authorized: true, ownerId: apiKeyAccess.ownerId };
        apiKeys.recordUsage?.({
          keyId: apiKeyAccess.keyId, projectId,
          method: request.method, route: url.pathname
        });
      }

      if (request.method === "GET" && jobId) {
        const job = queue.get(jobId);
        if (!job || job.projectId !== projectId) {
          sendJSON(response, 404, { success: false, error: "Function job not found.", code: "JOB_NOT_FOUND" });
          return;
        }
        sendJSON(response, 200, { success: true, job });
        return;
      }

      if (request.method === "GET") {
        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit === null ? 50 : Number(rawLimit);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
          sendJSON(response, 400, { success: false, error: "Limit must be an integer from 1 to 100.", code: "INVALID_LIMIT" });
          return;
        }
        sendJSON(response, 200, { success: true, jobs: queue.listProject(projectId, limit) });
        return;
      }

      const body = await readBody(request);
      if (Object.keys(body).some(key => !["functionName", "payload", "maxAttempts"].includes(key))) {
        sendJSON(response, 400, { success: false, error: "Unsupported function job fields.", code: "INVALID_JOB_FIELDS" });
        return;
      }
      if (typeof body.functionName !== "string" || !FUNCTION_NAME.test(body.functionName)) {
        sendJSON(response, 400, { success: false, error: "Function name is invalid.", code: "INVALID_FUNCTION_NAME" });
        return;
      }
      if (Array.isArray(availableFunctions) && !availableFunctions.includes(body.functionName)) {
        sendJSON(response, 400, { success: false, error: "This function is not registered by the platform runtime.", code: "FUNCTION_NOT_REGISTERED" });
        return;
      }
      const maxAttempts = body.maxAttempts === undefined ? 3 : body.maxAttempts;
      if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
        sendJSON(response, 400, { success: false, error: "maxAttempts must be an integer from 1 to 10.", code: "INVALID_MAX_ATTEMPTS" });
        return;
      }
      const job = queue.enqueue({
        projectId, functionName: body.functionName,
        payload: body.payload === undefined ? null : body.payload,
        maxAttempts
      });
      sendJSON(response, 202, { success: true, job });
    } catch (error) {
      const clientError = [400, 413, 415].includes(error?.status) &&
        typeof error?.code === "string";
      const knownJobError = error?.code === "JOB_DATA_TOO_LARGE" ||
        error?.code === "INVALID_JOB" || error?.code === "INVALID_JOB_JSON";
      const status = clientError ? error.status : knownJobError ? 400 : 500;
      sendJSON(response, status, {
        success: false,
        error: clientError || knownJobError
          ? error.message
          : "The function job request could not be completed.",
        code: clientError || knownJobError
          ? error.code
          : "FUNCTION_JOB_REQUEST_FAILED"
      });
    }
  };
}
