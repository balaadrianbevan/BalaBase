/*
 * BALABASE PROJECT AI API
 * Authenticated, origin-checked, bounded AI generation endpoint.
 * Provider execution remains disabled until an operator registers an enabled provider.
 * FOR THE GLORY OF YAHUAH
 */

const MAX_BODY_BYTES = 16 * 1024;

function sendJSON(response, status, data, headers = {}) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  response.end(JSON.stringify(data));
}

function cookieToken(request) {
  const header = request.headers.cookie || "";
  const entry = header.split(";").map(value => value.trim()).find(value =>
    value.startsWith("balabase_session=") || value.startsWith("__Host-balabase_session=")
  );
  if (!entry) return null;
  try { return decodeURIComponent(entry.slice(entry.indexOf("=") + 1)); }
  catch { return null; }
}

function projectIdFromPath(pathname, action = "generate") {
  const match = pathname.match(new RegExp("^/api/ai/projects/([^/]+)/" + action + "$"));
  if (!match) return null;
  let value;
  try { value = decodeURIComponent(match[1]); }
  catch { return null; }
  if (!value || value.trim() !== value || value.length > 128 ||
      value.includes("/") || value.includes("\\") || value.includes("\0")) return null;
  return value;
}

async function readBody(request) {
  const contentType = request.headers["content-type"] || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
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
  if (Object.keys(body).some(key => !["provider", "prompt", "model"].includes(key))) {
    const error = new Error("Unsupported AI request fields.");
    error.status = 400; error.code = "INVALID_AI_FIELDS"; throw error;
  }
  return body;
}

export function createAiRoutes({ service, securityContextAuthenticator, allowedOrigin, projectAuthorization, usageStore } = {}) {
  if (!service || typeof service.generate !== "function" ||
      !securityContextAuthenticator || typeof securityContextAuthenticator.authenticateSession !== "function") {
    throw new TypeError("AI request service and trusted session authenticator are required.");
  }

  return async function aiRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");
      const usageProjectId = projectIdFromPath(url.pathname, "usage");
      const projectId = usageProjectId || projectIdFromPath(url.pathname, "generate");
      if (!projectId) { sendJSON(response, 404, { success: false, error: "AI endpoint not found.", code: "ENDPOINT_NOT_FOUND" }); return; }
      const usageRequest = usageProjectId !== null;
      if (request.method !== (usageRequest ? "GET" : "POST")) {
        sendJSON(response, 405, { success: false, error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }, { Allow: usageRequest ? "GET" : "POST" });
        return;
      }
      if (typeof allowedOrigin !== "string" || !allowedOrigin ||
          request.headers.origin !== allowedOrigin) {
        sendJSON(response, 403, { success: false, error: "Request origin is not allowed.", code: "ORIGIN_NOT_ALLOWED" });
        return;
      }
      const token = cookieToken(request);
      if (!token) { sendJSON(response, 401, { success: false, error: "Authentication required.", code: "UNAUTHENTICATED" }); return; }
      let securityContext;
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
      if (usageRequest) {
        if (!projectAuthorization || typeof projectAuthorization.requireAccess !== "function" ||
            !usageStore || typeof usageStore.getUsage !== "function") {
          sendJSON(response, 503, { success: false, error: "AI usage reporting is unavailable.", code: "AI_USAGE_UNAVAILABLE" }); return;
        }
        let access;
        try {
          access = await projectAuthorization.requireAccess({ securityContext, projectId, permission: "ai:use" });
        } catch {
          sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" }); return;
        }
        if (!access || access.authorized !== true) {
          sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" }); return;
        }
        const periodStart = Math.floor(Date.now() / 86400000) * 86400000;
        const usage = usageStore.getUsage(projectId, periodStart);
        const dailyLimit = service.limits?.maxRequestsPerDay ?? 100;
        sendJSON(response, 200, { success: true, usage: {
          periodStart, requests: usage.requests, inputChars: usage.inputChars,
          outputChars: usage.outputChars, dailyLimit,
          remaining: Math.max(0, dailyLimit - usage.requests)
        }});
        return;
      }
      const body = await readBody(request);
      const cancellation = new AbortController();
      const onRequestAborted = () => {
        cancellation.abort();
        if (!response.destroyed && typeof response.destroy === "function") response.destroy();
      };
      const onResponseClosed = () => {
        if (!response.writableEnded) cancellation.abort();
      };
      if (request.aborted || response.destroyed) cancellation.abort();
      request.once?.("aborted", onRequestAborted);
      response.once?.("close", onResponseClosed);
      try {
        const result = await service.generate({
          securityContext, projectId,
          provider: body.provider, prompt: body.prompt,
          model: body.model === undefined ? null : body.model,
          signal: cancellation.signal
        });
        sendJSON(response, 200, { success: true, result });
      } finally {
        request.removeListener?.("aborted", onRequestAborted);
        response.removeListener?.("close", onResponseClosed);
      }
    } catch (error) {
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      sendJSON(response, status, {
        success: false,
        error: status >= 500 ? "The AI request could not be completed." : error.message,
        code: error?.code || "AI_REQUEST_FAILED"
      });
    }
  };
}
