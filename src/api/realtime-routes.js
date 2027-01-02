/*
 * BALABASE AUTHENTICATED REALTIME HTTP TRANSPORT
 * Server-Sent Events subscriptions and scoped project publishing.
 * Fan-out is in-process; bounded event history is persisted per instance for SSE replay.
 * FOR THE GLORY OF YAHUAH
 */
import { RealtimeAuthorizationError } from "../realtime/realtime-authorization-policy.js";
import { RealtimeBrokerError } from "../realtime/realtime-event-broker.js";
const MAX_BODY_BYTES = 64 * 1024;
const MAX_PENDING_SSE_FRAMES = 1000;
class RealtimeRouteError extends Error {
  constructor(message, status = 400, code = "REALTIME_API_ERROR") {
    super(message); this.name = "RealtimeRouteError"; this.status = status; this.code = code;
  }
}
function sendJSON(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(payload));
}
function getSessionCookie(request) {
  return (request.headers.cookie || "").split(";").map(v => v.trim()).find(v =>
    v.startsWith("balabase_session=") || v.startsWith("__Host-balabase_session="));
}
function decodeId(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded || decoded.trim() !== decoded || decoded.length > 128 || decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0") || decoded === "." || decoded === "..") throw new Error();
    return decoded;
  } catch { throw new RealtimeRouteError("Invalid project ID.", 400, "INVALID_PROJECT_ID"); }
}
async function readJSON(request) {
  if (!(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
    throw new RealtimeRouteError("Content-Type must be application/json.", 415, "UNSUPPORTED_MEDIA_TYPE");
  }
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RealtimeRouteError("Request body is too large.", 413, "BODY_TOO_LARGE");
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new RealtimeRouteError("Invalid JSON request body.", 400, "INVALID_JSON"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RealtimeRouteError("A JSON object is required.", 400, "INVALID_JSON");
  return body;
}
export function createRealtimeRoutes({
  broker, authorizationPolicy, securityContextAuthenticator, apiKeys,
  maxPublishesPerMinute = 120, maxTrackedProjects = 10000, clock = Date.now
} = {}) {
  if (!broker || typeof broker.subscribe !== "function" || typeof broker.publish !== "function") throw new TypeError("A valid realtime event broker is required.");
  if (!authorizationPolicy || typeof authorizationPolicy.authorizeSubscribe !== "function" || typeof authorizationPolicy.authorizePublish !== "function") throw new TypeError("A realtime authorization policy is required.");
  if (!securityContextAuthenticator || typeof securityContextAuthenticator.authenticateSession !== "function") throw new TypeError("A trusted session authenticator is required.");
  if (!Number.isSafeInteger(maxPublishesPerMinute) || maxPublishesPerMinute < 1 || maxPublishesPerMinute > 10000 ||
      !Number.isSafeInteger(maxTrackedProjects) || maxTrackedProjects < 1 || maxTrackedProjects > 100000 ||
      typeof clock !== "function") {
    throw new TypeError("Realtime publish rate-limit settings are invalid.");
  }
  const publishWindows = new Map();
  function consumePublish(projectId) {
    const now = clock();
    if (!Number.isSafeInteger(now) || now < 0) throw new RealtimeRouteError("Realtime rate limiting is unavailable.", 503, "RATE_LIMIT_UNAVAILABLE");
    for (const [key, entry] of publishWindows) {
      if (now - entry.startedAt >= 60000) publishWindows.delete(key);
    }
    let entry = publishWindows.get(projectId);
    if (!entry) {
      if (publishWindows.size >= maxTrackedProjects) {
        throw new RealtimeRouteError("Realtime publish capacity is temporarily unavailable.", 503, "RATE_LIMIT_CAPACITY");
      }
      entry = { startedAt: now, count: 0 };
      publishWindows.set(projectId, entry);
    }
    if (entry.count >= maxPublishesPerMinute) {
      throw new RealtimeRouteError("Realtime project publish rate limit exceeded.", 429, "RATE_LIMIT_EXCEEDED");
    }
    entry.count++;
  }
  return async function realtimeRoutes(request, response) {
    try {
      const url = new URL(request.url, "http://localhost");
      const match = url.pathname.match(/^\/api\/realtime\/projects\/([^/]+)\/events$/);
      if (!match) { sendJSON(response, 404, { success: false, error: "Realtime endpoint not found.", code: "ENDPOINT_NOT_FOUND" }); return; }
      const projectId = decodeId(match[1]);
      const method = request.method;
      if (method !== "GET" && method !== "POST") { sendJSON(response, 405, { success: false, error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }); return; }
      const topic = url.searchParams.get("topic");
      if (!topic) throw new RealtimeRouteError("A topic query parameter is required.", 400, "INVALID_REALTIME_TOPIC");
      const cookie = getSessionCookie(request);
      const authorization = request.headers.authorization || "";
      const bearer = typeof authorization === "string" ? authorization.match(/^Bearer ([A-Za-z0-9._~-]+)$/) : null;
      let securityContext = null; let verifiedKey = null;
      if (cookie) {
        let token;
        try { token = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1)); }
        catch { throw new RealtimeRouteError("Invalid authentication cookie.", 401, "UNAUTHENTICATED"); }
        try { securityContext = await securityContextAuthenticator.authenticateSession(token); }
        catch (error) {
          const status = error?.status === 503 ? 503 : 401;
          throw new RealtimeRouteError(status === 503 ? "Authentication is temporarily unavailable." : "Invalid or expired session.", status, status === 503 ? "AUTHENTICATION_UNAVAILABLE" : "UNAUTHENTICATED");
        }
        if (!securityContext || typeof securityContext !== "object") throw new RealtimeRouteError("Invalid or expired session.", 401, "UNAUTHENTICATED");
      } else if (bearer && apiKeys) {
        const requiredScope = method === "GET" ? "realtime:subscribe" : "realtime:publish";
        verifiedKey = apiKeys.verify(bearer[1], { projectId, requiredScope });
        if (!verifiedKey) throw new RealtimeRouteError("Invalid, expired, revoked, or insufficient API key.", 401, "INVALID_API_KEY");
      } else throw new RealtimeRouteError("Authentication required.", 401, "UNAUTHENTICATED");

      if (method === "POST") {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => !["type", "payload"].includes(key))) throw new RealtimeRouteError("Unsupported realtime event fields.", 400, "INVALID_EVENT_FIELDS");
        if (verifiedKey) {
          consumePublish(projectId);
          apiKeys.recordUsage?.({ keyId: verifiedKey.keyId, projectId, method, route: url.pathname });
        } else {
          await authorizationPolicy.authorizePublish({ securityContext, projectId, topic });
          consumePublish(projectId);
        }
        const result = typeof broker.publishAsync === "function"
          ? await broker.publishAsync({ projectId, topic, type: body.type || "message", payload: body.payload })
          : broker.publish({ projectId, topic, type: body.type || "message", payload: body.payload });
        sendJSON(response, 202, { success: true, eventId: result.event.id, delivered: result.delivered, failed: result.failed });
        return;
      }
      if (verifiedKey) apiKeys.recordUsage?.({ keyId: verifiedKey.keyId, projectId, method, route: url.pathname });
      else await authorizationPolicy.authorizeSubscribe({ securityContext, projectId, topic });

      const lastEventId = request.headers["last-event-id"] ?? null;
      if (lastEventId !== null &&
          (typeof lastEventId !== "string" || !/^[0-9a-f-]{36}$/i.test(lastEventId))) {
        throw new RealtimeRouteError("Last-Event-ID is invalid.", 400, "INVALID_REPLAY_CURSOR");
      }
      let replayEvents = [];
      let replaying = true;
      const pendingEvents = [];
      const replayedIds = new Set();
      let closed = false;
      let writing = false;
      let waitingForDrain = false;
      let drainListener = null;
      const pendingFrames = [];
      let unsubscribe = () => false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        pendingFrames.length = 0;
        if (drainListener) response.removeListener("drain", drainListener);
        drainListener = null;
        unsubscribe();
        if (!response.writableEnded) response.end();
      };
      const flushFrames = () => {
        if (closed || writing || waitingForDrain || response.writableEnded) return;
        writing = true;
        while (pendingFrames.length > 0) {
          const frame = pendingFrames.shift();
          if (!response.write(frame)) {
            writing = false;
            waitingForDrain = true;
            drainListener = () => {
              drainListener = null;
              waitingForDrain = false;
              flushFrames();
            };
            response.once("drain", drainListener);
            return;
          }
        }
        writing = false;
      };
      const enqueueFrame = frame => {
        if (closed || response.writableEnded) return false;
        if (pendingFrames.length >= MAX_PENDING_SSE_FRAMES) {
          cleanup();
          return false;
        }
        pendingFrames.push(frame);
        flushFrames();
        return !closed;
      };
      unsubscribe = broker.subscribe({
        projectId, topic,
        listener(event) {
          if (closed || response.writableEnded) return;
          if (replaying) {
            if (pendingEvents.length >= MAX_PENDING_SSE_FRAMES) { cleanup(); return; }
            pendingEvents.push(event);
            return;
          }
          if (replayedIds.has(event.id)) return;
          const frame = `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
          enqueueFrame(frame);
        }
      });
      try {
        if (lastEventId) replayEvents = typeof broker.replayAsync === "function"
          ? await broker.replayAsync({ projectId, topic, afterEventId: lastEventId, limit: 500 })
          : broker.replay({ projectId, topic, afterEventId: lastEventId, limit: 500 });
      } catch (error) {
        unsubscribe();
        throw error;
      }
      response.on("close", cleanup);
      request.on?.("aborted", cleanup);
      const streamFinished = new Promise(resolve => {
        response.once("close", resolve);
        response.once("finish", resolve);
      });
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store",
        Connection: "keep-alive", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff"
      });
      enqueueFrame("retry: 3000\n: connected\n\n");
      for (const event of replayEvents) {
        replayedIds.add(event.id);
        const frame = `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        if (!enqueueFrame(frame)) break;
      }
      replaying = false;
      for (const event of pendingEvents) {
        if (closed || response.writableEnded) break;
        if (replayedIds.has(event.id)) continue;
        const frame = `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        if (!enqueueFrame(frame)) break;
      }
      await streamFinished;
      cleanup();
    } catch (error) {
      if (response.headersSent) { if (!response.writableEnded) response.end(); return; }
      let status = 500;
      if (error instanceof RealtimeRouteError) status = error.status;
      else if (error instanceof RealtimeAuthorizationError) status = 403;
      else if (error instanceof RealtimeBrokerError) {
        if (["SUBSCRIBER_LIMIT", "TOPIC_SUBSCRIBER_LIMIT", "BROKER_CLOSED", "EVENT_PERSISTENCE_FAILED", "REPLAY_UNAVAILABLE"].includes(error.code)) status = 503;
        else if (error.code === "REPLAY_CURSOR_NOT_FOUND") status = 410;
        else if (error.code === "EVENT_TOO_LARGE") status = 413;
        else if (["INVALID_REALTIME_KEY", "INVALID_EVENT_TYPE", "INVALID_EVENT_PAYLOAD", "INVALID_REPLAY_CURSOR", "INVALID_REPLAY_LIMIT"].includes(error.code)) status = 400;
      }
      sendJSON(response, status, { success: false, error: status === 500 ? "An internal realtime error occurred." : error.message, code: error.code || "REALTIME_API_ERROR" });
    }
  };
}
