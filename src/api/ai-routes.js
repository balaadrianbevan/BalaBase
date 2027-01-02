/*
 * BALABASE PROJECT AI API
 * Authenticated, origin-checked, bounded AI generation endpoint.
 * Provider execution remains disabled until an operator registers an enabled provider.
 * FOR THE GLORY OF YAHUAH
 */

import { getTrustedUserId } from "../security/security-context.js";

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

function hasSessionCookie(request) {
  return String(request.headers.cookie || "").split(";").some(value => {
    const entry = value.trim();
    return entry.startsWith("balabase_session=") || entry.startsWith("__Host-balabase_session=");
  });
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

function bearerToken(request) {
  const authorization = request.headers.authorization || "";
  const match = typeof authorization === "string"
    ? authorization.match(/^Bearer ([A-Za-z0-9._~-]+)$/) : null;
  return match?.[1] || null;
}

function conversationRouteFromPath(pathname) {
  const match = new RegExp("^/api/ai/projects/([^/]+)/conversations(?:/([^/]+))?$").exec(pathname);
  if (!match) return null;
  let projectId, conversationId = null;
  try {
    projectId = decodeURIComponent(match[1]);
    if (match[2]) conversationId = decodeURIComponent(match[2]);
  } catch { return null; }
  const valid = value => value && value.trim() === value && value.length <= 128 &&
    !value.includes("/") && !value.includes("\\") && !value.includes("\0");
  if (!valid(projectId) || (conversationId !== null && !valid(conversationId))) return null;
  return { projectId, conversationId };
}

async function readConversationBody(request) {
  const contentType = request.headers["content-type"] || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    const error = new Error("Content-Type must be application/json.");
    error.status = 415; error.code = "UNSUPPORTED_MEDIA_TYPE"; throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 128 * 1024) {
      const error = new Error("Conversation request is too large.");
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
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["title", "messages"].includes(key))) {
    const error = new Error("Conversation fields are invalid.");
    error.status = 400; error.code = "INVALID_AI_CONVERSATION_FIELDS"; throw error;
  }
  return body;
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
  if (Object.keys(body).some(key => !["provider", "prompt", "messages", "model"].includes(key))) {
    const error = new Error("Unsupported AI request fields.");
    error.status = 400; error.code = "INVALID_AI_FIELDS"; throw error;
  }
  const hasPrompt = Object.prototype.hasOwnProperty.call(body, "prompt");
  const hasMessages = Object.prototype.hasOwnProperty.call(body, "messages");
  if (hasPrompt === hasMessages) {
    const error = new Error("Provide either prompt or messages.");
    error.status = 400; error.code = "INVALID_AI_FIELDS"; throw error;
  }
  if (hasMessages) {
    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12) {
      const error = new Error("AI messages must contain between 1 and 12 entries.");
      error.status = 400; error.code = "INVALID_AI_MESSAGES"; throw error;
    }
    let total = 0;
    for (const message of body.messages) {
      if (!message || typeof message !== "object" ||
          !["system", "user", "assistant"].includes(message.role) ||
          typeof message.content !== "string" || !message.content.trim()) {
        const error = new Error("An AI message is invalid.");
        error.status = 400; error.code = "INVALID_AI_MESSAGES"; throw error;
      }
      total += message.content.length;
      if (total > 12000) {
        const error = new Error("AI conversation exceeds the input limit.");
        error.status = 413; error.code = "INVALID_AI_MESSAGES"; throw error;
      }
    }
  } else if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 12000) {
    const error = new Error("AI prompt is empty or exceeds the input limit.");
    error.status = 413; error.code = "INVALID_PROMPT"; throw error;
  }
  return body;
}

export function createAiRoutes({ service, securityContextAuthenticator, allowedOrigin, allowedOrigins, projectAuthorization, usageStore, apiKeys, conversationStore = null, logger = console } = {}) {
  const trustedOrigins = (Array.isArray(allowedOrigins) ? allowedOrigins : [allowedOrigin])
    .filter(value => typeof value === "string" && value.length > 0);
  if (!service || typeof service.generate !== "function" ||
      !securityContextAuthenticator || typeof securityContextAuthenticator.authenticateSession !== "function") {
    throw new TypeError("AI request service and trusted session authenticator are required.");
  }

  return async function aiRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");
      const personalRequest = url.pathname === "/api/ai/personal/generate";
      const conversationRoute = conversationRouteFromPath(url.pathname);
      const usageProjectId = projectIdFromPath(url.pathname, "usage");
      const providerStatusProjectId = projectIdFromPath(url.pathname, "providers");
      const projectId = personalRequest ? null : (conversationRoute?.projectId || usageProjectId || providerStatusProjectId || projectIdFromPath(url.pathname, "generate"));
      if (!projectId && !personalRequest) { sendJSON(response, 404, { success: false, error: "AI endpoint not found.", code: "ENDPOINT_NOT_FOUND" }); return; }
      const usageRequest = usageProjectId !== null;
      const providerStatusRequest = providerStatusProjectId !== null;
      const allowedMethods = personalRequest ? ["POST"] : (conversationRoute
        ? (conversationRoute.conversationId === null ? ["GET", "POST"] : ["GET", "PATCH", "DELETE"])
        : (usageRequest || providerStatusRequest ? ["GET"] : ["POST"]));
      if (!allowedMethods.includes(request.method)) {
        sendJSON(response, 405, { success: false, error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }, { Allow: allowedMethods.join(", ") });
        return;
      }
      const sessionCookiePresent = hasSessionCookie(request);
      const token = sessionCookiePresent ? cookieToken(request) : null;
      const apiKeyToken = sessionCookiePresent ? null : bearerToken(request);
      const origin = request.headers.origin;
      if ((conversationRoute || personalRequest) && !sessionCookiePresent) {
        sendJSON(response, 401, { success: false, error: "This AI feature requires an authenticated user session.", code: "UNAUTHENTICATED" });
        return;
      }
      if (sessionCookiePresent && !token) {
        sendJSON(response, 401, { success: false, error: "Invalid authentication cookie.", code: "UNAUTHENTICATED" });
        return;
      }
      // Read-only usage requests may omit Origin on same-origin browser GETs.
      // Unsafe cookie-authenticated requests must always provide an explicitly trusted Origin.
      // Any Origin that is present is checked for both session and API-key authentication.
      const unsafeSessionRequest = sessionCookiePresent && request.method !== "GET" && request.method !== "HEAD";
      if ((unsafeSessionRequest && (!origin || !trustedOrigins.includes(origin))) ||
          (origin !== undefined && (!origin || !trustedOrigins.includes(origin)))) {
        sendJSON(response, 403, { success: false, error: "Request origin is not allowed.", code: "ORIGIN_NOT_ALLOWED" });
        return;
      }
      if (!token && !apiKeyToken) {
        sendJSON(response, 401, { success: false, error: "Authentication required.", code: "UNAUTHENTICATED" });
        return;
      }
      let securityContext = null;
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
      } else if (!apiKeys || typeof apiKeys.verify !== "function") {
        sendJSON(response, 401, { success: false, error: "Invalid API key.", code: "INVALID_API_KEY" });
        return;
      }
      const personalAccountId = personalRequest ? getTrustedUserId(securityContext) : null;
      if (personalRequest && (!token || typeof personalAccountId !== "string" || !personalAccountId)) {
        sendJSON(response, 401, { success: false, error: "A trusted account identity is required for personal AI chat.", code: "UNAUTHENTICATED" });
        return;
      }
      if (providerStatusRequest) {
        // Provider diagnostics are deliberately session-only. They expose no
        // endpoint, credential, model configuration, or upstream error detail.
        if (!token) {
          sendJSON(response, 401, { success: false, error: "Provider diagnostics require an authenticated user session.", code: "UNAUTHENTICATED" });
          return;
        }
        if (!projectAuthorization || typeof projectAuthorization.requireAccess !== "function") {
          sendJSON(response, 503, { success: false, error: "Project authorization is unavailable.", code: "PROJECT_AUTHORIZATION_UNAVAILABLE" });
          return;
        }
        let access;
        try {
          access = await projectAuthorization.requireAccess({ securityContext, projectId, permission: "ai:use" });
        } catch {
          sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" });
          return;
        }
        if (!access || access.authorized !== true || typeof access.userId !== "string" || !access.userId) {
          sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" });
          return;
        }
        const registry = service.registry;
        if (!registry || typeof registry.list !== "function" || typeof registry.get !== "function") {
          sendJSON(response, 503, { success: false, error: "AI provider diagnostics are unavailable.", code: "AI_PROVIDER_DIAGNOSTICS_UNAVAILABLE" });
          return;
        }
        const providers = await Promise.all(registry.list().map(async entry => {
          if (entry?.enabled !== true || typeof entry.name !== "string") {
            return { name: entry?.name || "unknown", enabled: false, healthy: null };
          }
          let healthy = false;
          try {
            const adapter = registry.get(entry.name);
            healthy = typeof adapter.checkHealth === "function" && await adapter.checkHealth() === true;
          } catch {
            healthy = false;
          }
          return { name: entry.name, enabled: true, healthy };
        }));
        sendJSON(response, 200, {
          success: true,
          providers,
          healthyProviderCount: providers.filter(item => item.enabled && item.healthy === true).length
        });
        return;
      }
      if (conversationRoute) {
        if (!conversationStore || typeof conversationStore.list !== "function" ||
            typeof conversationStore.create !== "function" || !projectAuthorization ||
            typeof projectAuthorization.requireAccess !== "function") {
          sendJSON(response, 503, { success: false, error: "AI conversation history is unavailable.", code: "AI_CONVERSATIONS_UNAVAILABLE" });
          return;
        }
        let access;
        try {
          access = await projectAuthorization.requireAccess({ securityContext, projectId, permission: "ai:use" });
        } catch {
          sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" });
          return;
        }
        if (!access || access.authorized !== true || typeof access.userId !== "string" || !access.userId) {
          sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" });
          return;
        }
        const owner = access.userId;
        const conversationId = conversationRoute.conversationId;
        if (conversationId === null && request.method === "GET") {
          const rawLimit = url.searchParams.get("limit");
          const rawBefore = url.searchParams.get("before");
          const limit = rawLimit === null ? 25 : Number(rawLimit);
          const before = rawBefore === null ? null : Number(rawBefore);
          const conversations = conversationStore.list({ projectId, userId: owner, limit, before });
          sendJSON(response, 200, { success: true, conversations });
          return;
        }
        if (conversationId === null && request.method === "POST") {
          const body = await readConversationBody(request);
          const conversation = conversationStore.create({ projectId, userId: owner, title: body.title, messages: body.messages });
          sendJSON(response, 201, { success: true, conversation });
          return;
        }
        if (conversationId !== null && request.method === "GET") {
          const conversation = conversationStore.get({ id: conversationId, projectId, userId: owner });
          if (!conversation) { sendJSON(response, 404, { success: false, error: "Conversation not found.", code: "AI_CONVERSATION_NOT_FOUND" }); return; }
          sendJSON(response, 200, { success: true, conversation });
          return;
        }
        if (conversationId !== null && request.method === "PATCH") {
          const body = await readConversationBody(request);
          if (body.title === undefined && body.messages === undefined) {
            sendJSON(response, 400, { success: false, error: "At least one conversation field is required.", code: "INVALID_AI_CONVERSATION_FIELDS" });
            return;
          }
          const conversation = conversationStore.update({ id: conversationId, projectId, userId: owner, title: body.title, messages: body.messages });
          if (!conversation) { sendJSON(response, 404, { success: false, error: "Conversation not found.", code: "AI_CONVERSATION_NOT_FOUND" }); return; }
          sendJSON(response, 200, { success: true, conversation });
          return;
        }
        if (conversationId !== null && request.method === "DELETE") {
          const deleted = conversationStore.delete({ id: conversationId, projectId, userId: owner });
          if (!deleted) { sendJSON(response, 404, { success: false, error: "Conversation not found.", code: "AI_CONVERSATION_NOT_FOUND" }); return; }
          sendJSON(response, 200, { success: true, deleted: true });
          return;
        }
      }
      if (usageRequest) {
        if (!usageStore || typeof usageStore.getUsage !== "function" ||
            (token && (!projectAuthorization || typeof projectAuthorization.requireAccess !== "function"))) {
          sendJSON(response, 503, { success: false, error: "AI usage reporting is unavailable.", code: "AI_USAGE_UNAVAILABLE" }); return;
        }
        if (token) {
          let access;
          try {
            access = await projectAuthorization.requireAccess({ securityContext, projectId, permission: "ai:use" });
          } catch {
            sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" }); return;
          }
          if (!access || access.authorized !== true) {
            sendJSON(response, 403, { success: false, error: "AI access is not authorized.", code: "AI_ACCESS_DENIED" }); return;
          }
        } else {
          let verified;
          try { verified = apiKeys.verify(apiKeyToken, { projectId, requiredScope: "ai:use" }); }
          catch {
            sendJSON(response, 503, { success: false, error: "API key verification is unavailable.", code: "API_KEY_VERIFICATION_UNAVAILABLE" }); return;
          }
          if (!verified) {
            sendJSON(response, 401, { success: false, error: "Invalid, expired, revoked, or insufficient API key.", code: "INVALID_API_KEY" }); return;
          }
          let project;
          try {
            const store = projectAuthorization?.projectStore;
            project = store && typeof store.getProject === "function"
              ? await store.getProject(projectId) : null;
          } catch {
            sendJSON(response, 503, { success: false, error: "Project ownership could not be verified.", code: "PROJECT_LOOKUP_UNAVAILABLE" }); return;
          }
          if (!project || typeof project.owner_user_id !== "string" || !project.owner_user_id) {
            sendJSON(response, 404, { success: false, error: "Project not found.", code: "PROJECT_NOT_FOUND" }); return;
          }
          try {
            apiKeys.recordUsage?.({ keyId: verified.keyId, projectId, method: "GET", route: url.pathname });
          } catch {
            sendJSON(response, 503, { success: false, error: "API key usage could not be recorded.", code: "API_KEY_USAGE_UNAVAILABLE" }); return;
          }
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
      const streamResponse = typeof request.headers.accept === "string" &&
        request.headers.accept.split(",").some(value => value.trim().startsWith("text/event-stream"));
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
        if (streamResponse) {
          response.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store, no-transform",
            "X-Content-Type-Options": "nosniff",
            "X-Accel-Buffering": "no"
          });
        }
        let streamedChars = 0;
        const result = await service.generate({
          securityContext, apiKeyToken, projectId,
          accountId: personalRequest ? personalAccountId : null,
          provider: body.provider, prompt: body.prompt, messages: body.messages,
          model: body.model === undefined ? null : body.model,
          signal: cancellation.signal,
          onChunk: streamResponse ? chunk => {
            streamedChars += chunk.length;
            if (!response.destroyed && !response.writableEnded) {
              response.write("data: " + JSON.stringify({ type: "delta", text: chunk }) + "\n\n");
            }
          } : null
        });
        if (streamResponse) {
          if (!streamedChars && typeof result.text === "string" && result.text) {
            response.write("data: " + JSON.stringify({ type: "delta", text: result.text }) + "\n\n");
          }
          if (!response.destroyed && !response.writableEnded) {
            response.write("data: " + JSON.stringify({ type: "done", result: {
              requestId: result.requestId, provider: result.provider, model: result.model, usage: result.usage
            }}) + "\n\n");
            response.end();
          }
        } else {
          sendJSON(response, 200, { success: true, result });
        }
      } catch (error) {
        if (!streamResponse) throw error;
        if (typeof error?.requestId === "string" && typeof logger?.error === "function") {
          // Stream failures must be diagnosable without logging prompts, identities,
          // cookies, credentials, or upstream response bodies.
          logger.error(JSON.stringify({
            event: "balabase.ai.generation_failed",
            requestId: error.requestId,
            code: typeof error.code === "string" ? error.code : "AI_REQUEST_FAILED",
            status: Number.isInteger(error.status) ? error.status : 500,
            upstreamStatus: Number.isInteger(error.upstreamStatus) ? error.upstreamStatus : null
          }));
        }
        if (!response.destroyed && !response.writableEnded) {
          if (!response.headersSent) {
            response.writeHead(Number.isInteger(error?.status) ? error.status : 500, {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-store, no-transform",
              "X-Content-Type-Options": "nosniff"
            });
          }
          response.write("data: " + JSON.stringify({
            type: "error",
            error: error?.status >= 500 ? "The AI request could not be completed." : error.message,
            code: error?.code || "AI_REQUEST_FAILED",
            ...(typeof error?.requestId === "string" ? { requestId: error.requestId } : {})
          }) + "\n\n");
          response.end();
        }
      } finally {
        request.removeListener?.("aborted", onRequestAborted);
        response.removeListener?.("close", onResponseClosed);
      }
    } catch (error) {
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      sendJSON(response, status, {
        success: false,
        error: status >= 500 ? "The AI request could not be completed." : error.message,
        code: error?.code || "AI_REQUEST_FAILED",
        ...(typeof error?.requestId === "string" ? { requestId: error.requestId } : {})
      });
      if (typeof error?.requestId === "string" && typeof logger?.error === "function") {
        // Never log prompts, identities, cookies, credentials, or upstream response bodies.
        logger.error(JSON.stringify({
          event: "balabase.ai.generation_failed",
          requestId: error.requestId,
          code: typeof error.code === "string" ? error.code : "AI_REQUEST_FAILED",
          status,
          upstreamStatus: Number.isInteger(error.upstreamStatus) ? error.upstreamStatus : null
        }));
      }
    }
  };
}
