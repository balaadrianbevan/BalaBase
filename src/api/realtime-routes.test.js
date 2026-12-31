import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { RealtimeEventBroker } from "../realtime/realtime-event-broker.js";
import { RealtimeAuthorizationPolicy } from "../realtime/realtime-authorization-policy.js";
import { createRealtimeRoutes } from "./realtime-routes.js";
function createResponse() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    headersSent: false, writableEnded: false, statusCode: null, headers: {}, chunks: [],
    writeHead(status, headers) { this.headersSent = true; this.statusCode = status; this.headers = headers; },
    write(chunk) { this.chunks.push(chunk); return true; },
    end(chunk) { if (chunk) this.chunks.push(chunk); this.writableEnded = true; this.emit("finish"); this.emit("close"); }
  });
}
function request(url, method = "GET", body = null, auth = "session") {
  const req = new EventEmitter();
  req.url = url; req.method = method;
  req.headers = { cookie: auth === "session" ? "balabase_session=valid-session-token-123456789" : "", authorization: auth === "key" ? "Bearer bb_live_realtime_key" : "", "content-type": "application/json" };
  req[Symbol.asyncIterator] = async function* () { if (body !== null) yield Buffer.from(JSON.stringify(body)); };
  return req;
}
const broker = new RealtimeEventBroker();
const authorized = [];
const policy = new RealtimeAuthorizationPolicy({
  async authorize({ securityContext, projectId, permission }) {
    authorized.push([permission, projectId]);
    if (!securityContext) throw new Error("missing trusted context");
    return { authorized: true, projectId, permission };
  }
});
const apiKeys = {
  verify(token, { projectId, requiredScope }) {
    if (token !== "bb_live_realtime_key" || projectId !== "p1" || !["realtime:subscribe", "realtime:publish"].includes(requiredScope)) return null;
    return { keyId: "key-1", projectId, scopes: [requiredScope] };
  },
  recordUsage() {}
};
const handler = createRealtimeRoutes({
  broker, authorizationPolicy: policy,
  securityContextAuthenticator: { async authenticateSession(token) {
    if (token !== "valid-session-token-123456789") throw new Error("bad session");
    return Object.freeze({});
  } },
  apiKeys
});
test("rejects unauthenticated realtime requests", async () => {
  const response = createResponse();
  await handler(request("/api/realtime/projects/p1/events?topic=updates", "GET", null, "none"), response);
  assert.equal(response.statusCode, 401);
});
test("publishes authorized project events", async () => {
  let received;
  broker.subscribe({ projectId: "p1", topic: "updates", listener: event => { received = event; } });
  const response = createResponse();
  await handler(request("/api/realtime/projects/p1/events?topic=updates", "POST", { type: "changed", payload: { id: 7 } }), response);
  assert.equal(response.statusCode, 202);
  assert.equal(received.payload.id, 7);
  assert.equal(authorized.at(-1)[1], "p1");
});
test("streams authorized events to SSE subscribers and releases them on disconnect", async () => {
  const response = createResponse();
  const req = request("/api/realtime/projects/p1/events?topic=stream", "GET");
  const pending = handler(req, response);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(response.statusCode, 200);
  assert.equal(broker.getStats().subscribers, 2);
  broker.publish({ projectId: "p1", topic: "stream", type: "update", payload: { ok: true } });
  assert.ok(response.chunks.some(chunk => String(chunk).includes("event: update")));
  response.emit("close");
  await pending;
  assert.equal(broker.getStats().subscribers, 1);
});
test("returns a bounded 503 response when subscriber capacity is exhausted", async () => {
  const fullBroker = new RealtimeEventBroker({ maxSubscribers: 1 });
  fullBroker.subscribe({ projectId: "p1", topic: "full", listener() {} });
  const fullHandler = createRealtimeRoutes({
    broker: fullBroker, authorizationPolicy: policy,
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({}); } }
  });
  const response = createResponse();
  await fullHandler(request("/api/realtime/projects/p1/events?topic=full"), response);
  assert.equal(response.statusCode, 503);
  assert.equal(response.chunks.join("").includes("SUBSCRIBER_LIMIT"), true);
  fullBroker.close();
});

test("accepts a correctly scoped API key for realtime publishing", async () => {
  const response = createResponse();
  await handler(request("/api/realtime/projects/p1/events?topic=updates", "POST", { payload: "api-key" }, "key"), response);
  assert.equal(response.statusCode, 202);
});
test("enforces a bounded per-project publish rate limit", async () => {
  let now = 10_000;
  const limitedBroker = new RealtimeEventBroker();
  const limited = createRealtimeRoutes({
    broker: limitedBroker, authorizationPolicy: policy,
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({}); } },
    maxPublishesPerMinute: 1, clock: () => now
  });
  const first = createResponse();
  await limited(request("/api/realtime/projects/p1/events?topic=limited", "POST", { payload: 1 }), first);
  assert.equal(first.statusCode, 202);
  const second = createResponse();
  await limited(request("/api/realtime/projects/p1/events?topic=limited", "POST", { payload: 2 }), second);
  assert.equal(second.statusCode, 429);
  assert.equal(second.chunks.join("").includes("RATE_LIMIT_EXCEEDED"), true);
  now += 60_000;
  const third = createResponse();
  await limited(request("/api/realtime/projects/p1/events?topic=limited", "POST", { payload: 3 }), third);
  assert.equal(third.statusCode, 202);
  limitedBroker.close();
});

test("rejects whitespace-padded project identifiers before authorization", async () => {
  const response = createResponse();
  await handler(request("/api/realtime/projects/%20p1/events?topic=updates"), response);
  assert.equal(response.statusCode, 400);
});

test("rejects malformed event fields and invalid topics", async () => {
  const badBody = createResponse();
  await handler(request("/api/realtime/projects/p1/events?topic=updates", "POST", { admin: true }), badBody);
  assert.equal(badBody.statusCode, 400);
  const badTopic = createResponse();
  await handler(request("/api/realtime/projects/p1/events?topic=../private"), badTopic);
  assert.equal(badTopic.statusCode, 403);
});


test("replays authorized persisted events after the Last-Event-ID cursor", async () => {
  const event = {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "p1", topic: "stream", type: "update",
    payload: { n: 2 }, createdAt: 2
  };
  const replayBroker = {
    subscribe() { return () => true; },
    publish() { return { event: {} }; },
    replay(args) {
      assert.equal(args.projectId, "p1");
      assert.equal(args.topic, "stream");
      assert.equal(args.afterEventId, "00000000-0000-4000-8000-000000000000");
      return [event];
    }
  };
  const replayHandler = createRealtimeRoutes({
    broker: replayBroker, authorizationPolicy: policy,
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({}); } }
  });
  const response = createResponse();
  const req = request("/api/realtime/projects/p1/events?topic=stream");
  req.headers["last-event-id"] = "00000000-0000-4000-8000-000000000000";
  const pending = replayHandler(req, response);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(response.statusCode, 200);
  assert.ok(response.chunks.some(chunk => String(chunk).includes("id: 11111111-1111-4111-8111-111111111111")));
  assert.ok(response.chunks.some(chunk => String(chunk).includes("event: update")));
  response.emit("close");
  await pending;
});

test("rejects malformed Last-Event-ID before opening an SSE stream", async () => {
  const response = createResponse();
  const req = request("/api/realtime/projects/p1/events?topic=stream");
  req.headers["last-event-id"] = "invalid";
  await handler(req, response);
  assert.equal(response.statusCode, 400);
});


test("queues SSE frames during temporary response backpressure and resumes on drain", async () => {
  const response = createResponse();
  const attempted = [];
  let blockFirstWrite = true;
  response.write = function (chunk) {
    attempted.push(chunk);
    if (blockFirstWrite) { blockFirstWrite = false; return false; }
    this.chunks.push(chunk);
    return true;
  };
  const req = request("/api/realtime/projects/p1/events?topic=backpressure");
  const pending = handler(req, response);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(response.statusCode, 200);
  assert.equal(attempted.length, 1);
  assert.equal(response.writableEnded, false);

  broker.publish({
    projectId: "p1", topic: "backpressure", type: "queued",
    payload: { deliveredAfterDrain: true }
  });
  assert.equal(attempted.length, 1);
  assert.equal(response.writableEnded, false);

  response.emit("drain");
  assert.equal(attempted.length, 2);
  assert.ok(response.chunks.some(chunk => String(chunk).includes("event: queued")));
  assert.equal(response.writableEnded, false);

  response.emit("close");
  await pending;
});
