import assert from "node:assert/strict";
import { BalaBaseApiError, BalaBaseClient } from "./balabase-client.js";

const apiKey = "bb_live_" + "a".repeat(43);
const requests = [];
const fetchImpl = async (url, options) => {
  requests.push({ url, options });
  return new Response(JSON.stringify({ success: true, data: [] }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
};

assert.throws(() => new BalaBaseClient({ baseUrl: "http://example.com", apiKey, fetchImpl }), TypeError);
assert.throws(() => new BalaBaseClient({ baseUrl: "https://example.com", apiKey: "bad", fetchImpl }), TypeError);
assert.throws(() => new BalaBaseClient({ baseUrl: "https://user:pass@example.com", apiKey, fetchImpl }), TypeError);

const client = new BalaBaseClient({
  baseUrl: "https://api.balabase.example/",
  apiKey,
  fetchImpl
});

await client.database.listCollections("project/one");
assert.equal(requests[0].url, "https://api.balabase.example/api/database/projects/project%2Fone/collections");
assert.equal(requests[0].options.headers.get("authorization"), `Bearer ${apiKey}`);

await client.database.createRecord("p1", "customers", { name: "Ada" });
assert.equal(requests[1].options.method, "POST");
assert.equal(requests[1].options.headers.get("content-type"), "application/json");
assert.deepEqual(JSON.parse(requests[1].options.body), { name: "Ada" });

await client.storage.uploadFile("p1", "report.txt", "hello", "text/plain");
assert.equal(requests[2].options.headers.get("x-file-name"), "report.txt");
assert.equal(requests[2].options.body, "hello");

await assert.rejects(
  () => client.request("//attacker.example/path"),
  TypeError
);

const failedClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async () => new Response(JSON.stringify({
    success: false, error: "Scope denied", code: "INVALID_API_KEY"
  }), { status: 401, headers: { "content-type": "application/json" } })
});
await assert.rejects(
  () => failedClient.database.listCollections("p1"),
  error => error instanceof BalaBaseApiError &&
    error.status === 401 && error.code === "INVALID_API_KEY"
);


const realtimeRequests = [];
const realtimeClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async (url, options) => {
    realtimeRequests.push({ url, options });
    if (options.method === "POST") {
      return new Response(JSON.stringify({ success: true, eventId: "evt-1" }), {
        status: 202, headers: { "content-type": "application/json" }
      });
    }
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          ": connected\n\nid: evt-1\nevent: update\ndata: {\"type\":\"update\",\"payload\":{\"ok\":true}}\n\n"
        ));
        controller.close();
      }
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  }
});
await realtimeClient.realtime.publish("p1", "updates", { value: 1 }, "changed");
assert.equal(realtimeRequests[0].options.method, "POST");
assert.match(realtimeRequests[0].url, /topic=updates$/);
assert.deepEqual(JSON.parse(realtimeRequests[0].options.body), {
  type: "changed", payload: { value: 1 }
});
const realtimeEvents = [];
const streamHandle = await realtimeClient.realtime.subscribe("p1", "updates", {
  lastEventId: "00000000-0000-4000-8000-000000000000",
  onEvent: event => realtimeEvents.push(event)
});
await streamHandle.done;
assert.equal(realtimeRequests[1].options.headers.get("accept"), "text/event-stream");
assert.equal(realtimeRequests[1].options.headers.get("authorization"), `Bearer ${apiKey}`);
assert.equal(realtimeRequests[1].options.headers.get("last-event-id"), "00000000-0000-4000-8000-000000000000");
assert.equal(realtimeEvents.length, 1);
assert.equal(realtimeEvents[0].id, "evt-1");
assert.equal(realtimeEvents[0].event, "update");
assert.equal(realtimeEvents[0].data.payload.ok, true);


const oversizedErrors = [];
const oversizedClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("data: " + "x".repeat(1024 * 1024 + 1)));
      controller.close();
    }
  }), { status: 200, headers: { "content-type": "text/event-stream" } })
});
const oversizedHandle = await oversizedClient.realtime.subscribe("p1", "updates", {
  onError: error => oversizedErrors.push(error)
});
await oversizedHandle.done;
assert.equal(oversizedErrors.length, 1);
assert.equal(oversizedErrors[0].code, "REALTIME_EVENT_TOO_LARGE");


await client.ai.getDailyUsage("project/one");
assert.equal(requests[3].url, "https://api.balabase.example/api/ai/projects/project%2Fone/usage");
assert.equal(requests[3].options.method, "GET");
assert.equal(requests[3].options.headers.get("authorization"), `Bearer ${apiKey}`);
await client.ai.generate("project/one", {
  provider: "openai-compatible", prompt: "Explain transactions", model: "gpt-example"
});
assert.equal(requests[4].url, "https://api.balabase.example/api/ai/projects/project%2Fone/generate");
assert.equal(requests[4].options.method, "POST");
assert.deepEqual(JSON.parse(requests[4].options.body), {
  provider: "openai-compatible", prompt: "Explain transactions", model: "gpt-example"
});
assert.equal(requests[4].options.headers.get("authorization"), `Bearer ${apiKey}`);

console.log("BalaBase JavaScript SDK tests passed.");


// Requests have a bounded default timeout and support caller cancellation.
await assert.rejects(
  () => client.request("/api/test", { timeoutMs: 0 }),
  TypeError
);
await assert.rejects(
  () => client.request("/api/test", { timeoutMs: 120001 }),
  TypeError
);

const timeoutClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
  })
});
await assert.rejects(
  () => timeoutClient.request("/api/slow", { timeoutMs: 5 }),
  error => error instanceof BalaBaseApiError && error.code === "REQUEST_TIMEOUT"
);

const abortController = new AbortController();
const abortPromise = timeoutClient.request("/api/cancelled", {
  timeoutMs: 1000,
  signal: abortController.signal
});
abortController.abort();
await assert.rejects(
  () => abortPromise,
  error => error instanceof BalaBaseApiError && error.code === "REQUEST_ABORTED"
);

console.log("BalaBase SDK cancellation and timeout tests passed.");


await client.database.batch("project/one", [
  { type: "create", collectionId: "customers", data: { name: "Grace" } },
  { type: "delete", collectionId: "customers", recordId: "record-1" }
], { timeoutMs: 5000 });
assert.equal(requests[5].url, "https://api.balabase.example/api/database/projects/project%2Fone/transactions");
assert.equal(requests[5].options.method, "POST");
assert.deepEqual(JSON.parse(requests[5].options.body), {
  operations: [
    { type: "create", collectionId: "customers", data: { name: "Grace" } },
    { type: "delete", collectionId: "customers", recordId: "record-1" }
  ]
});


const cancelledRealtimeController = new AbortController();
cancelledRealtimeController.abort();
let cancelledRealtimeFetches = 0;
const cancelledRealtimeClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async () => {
    cancelledRealtimeFetches += 1;
    throw new Error("A pre-cancelled subscription must not reach fetch.");
  }
});
await assert.rejects(
  () => cancelledRealtimeClient.realtime.subscribe("p1", "updates", {
    signal: cancelledRealtimeController.signal
  }),
  error => error instanceof BalaBaseApiError && error.code === "REQUEST_ABORTED"
);
assert.equal(cancelledRealtimeFetches, 0);

const duringConnectController = new AbortController();
const connectingRealtimeClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    duringConnectController.abort();
  })
});
await assert.rejects(
  () => connectingRealtimeClient.realtime.subscribe("p1", "updates", {
    signal: duringConnectController.signal
  }),
  error => error instanceof BalaBaseApiError && error.code === "REQUEST_ABORTED"
);


// Validate project identifiers before registering external cancellation listeners.
let invalidProjectSignalListeners = 0;
const invalidProjectSignal = {
  aborted: false,
  addEventListener() { invalidProjectSignalListeners += 1; },
  removeEventListener() {}
};
await assert.rejects(
  () => realtimeClient.realtime.subscribe("", "updates", {
    signal: invalidProjectSignal
  }),
  TypeError
);
assert.equal(invalidProjectSignalListeners, 0);


// Function-job SDK methods call the real scoped queue API and validate bounded inputs.
const functionRequests = [];
const functionClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example", apiKey,
  fetchImpl: async (url, options) => {
    functionRequests.push({ url, options });
    return new Response(JSON.stringify({ success: true, job: { id: "job-1" }, jobs: [] }), {
      status: options.method === "POST" ? 202 : 200, headers: { "content-type": "application/json" }
    });
  }
});
await functionClient.functions.enqueue("project/one", {
  functionName: "thumbnail.process", payload: { fileId: "file-1" }, maxAttempts: 4
}, { timeoutMs: 5000 });
assert.equal(functionRequests[0].url, "https://api.balabase.example/api/functions/projects/project%2Fone/jobs");
assert.equal(functionRequests[0].options.method, "POST");
assert.deepEqual(JSON.parse(functionRequests[0].options.body), {
  functionName: "thumbnail.process", payload: { fileId: "file-1" }, maxAttempts: 4
});
assert.equal(functionRequests[0].options.headers.get("authorization"), `Bearer ${apiKey}`);
await functionClient.functions.listJobs("project/one", { limit: 25 });
assert.equal(functionRequests[1].url, "https://api.balabase.example/api/functions/projects/project%2Fone/jobs?limit=25");
assert.equal(functionRequests[1].options.method, "GET");
assert.throws(() => functionClient.functions.enqueue("p1", { functionName: "../unsafe" }), TypeError);
assert.throws(() => functionClient.functions.enqueue("p1", { functionName: "valid.run", maxAttempts: 11 }), TypeError);
assert.throws(() => functionClient.functions.listJobs("p1", { limit: 101 }), TypeError);
console.log("BalaBase function-job SDK tests passed.");



const quotaRequests = [];
const quotaClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey: "bb_live_" + "A".repeat(43),
  fetchImpl: async (url, options) => {
    quotaRequests.push({ url, options });
    return new Response(JSON.stringify({ success: true, quota: { usedBytes: 5, maxBytes: 100 } }), {
      status: 200, headers: { "content-type": "application/json" }
    });
  }
});
const quotaResult = await quotaClient.storage.getQuota("project/one");
assert.equal(quotaRequests[0].url, "https://api.balabase.example/api/storage/projects/project%2Fone/quota");
assert.equal(quotaRequests[0].options.method, "GET");
assert.equal(quotaRequests[0].options.headers.get("authorization"), "Bearer bb_live_" + "A".repeat(43));
assert.equal(quotaResult.quota.usedBytes, 5);
console.log("BalaBase storage quota SDK tests passed.");


const inspectedJobs = [];
let pollingCall = 0;
const pollingClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async (url, options) => {
    inspectedJobs.push({ url, options });
    pollingCall++;
    const job = pollingCall === 1
      ? { id: "job-1", status: "running" }
      : { id: "job-1", status: "succeeded", result: { healthy: true } };
    return new Response(JSON.stringify({ success: true, job }), {
      status: 200, headers: { "content-type": "application/json" }
    });
  }
});
const terminalJob = await pollingClient.functions.waitForJob("project/one", "job/one", {
  intervalMs: 100, timeoutMs: 1000
});
assert.equal(terminalJob.status, "succeeded");
assert.equal(inspectedJobs.length, 2);
assert.equal(inspectedJobs[0].url, "https://api.balabase.example/api/functions/projects/project%2Fone/jobs/job%2Fone");
assert.equal(inspectedJobs[1].options.method, "GET");
console.log("BalaBase job inspection and polling tests passed.");

const requestsBeforeInvalidCursor = realtimeRequests.length;
await assert.rejects(
  () => realtimeClient.realtime.subscribe("p1", "updates", { lastEventId: "not-a-uuid" }),
  TypeError
);
assert.equal(realtimeRequests.length, requestsBeforeInvalidCursor);
console.log("BalaBase realtime resume cursor tests passed.");


const reconnectRequests = [];
const reconnectEvents = [];
const reconnectNotices = [];
let reconnectFetchCount = 0;
const reconnectClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async (url, options) => {
    reconnectRequests.push({ url, options });
    reconnectFetchCount++;
    const frames = reconnectFetchCount === 1
      ? ": connected\n\nid: 22222222-2222-4222-8222-222222222222\nevent: update\ndata: {\"value\":1}\n\n"
      : ": reconnected\n\n";
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frames));
        controller.close();
      }
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  }
});
const reconnectHandle = await reconnectClient.realtime.subscribeWithReconnect("p1", "updates", {
  initialDelayMs: 100,
  maxDelayMs: 100,
  maxAttempts: 1,
  onEvent: event => reconnectEvents.push(event),
  onReconnect: event => reconnectNotices.push(event)
});
await assert.rejects(
  () => reconnectHandle.done,
  error => error.code === "REALTIME_RECONNECT_EXHAUSTED"
);
assert.equal(reconnectRequests.length, 2);
assert.equal(reconnectRequests[1].options.headers.get("last-event-id"), "22222222-2222-4222-8222-222222222222");
assert.equal(reconnectEvents.length, 1);
assert.equal(reconnectNotices.length, 1);
assert.equal(reconnectNotices[0].lastEventId, "22222222-2222-4222-8222-222222222222");
console.log("BalaBase realtime automatic reconnect and resume tests passed.");

await assert.rejects(
  () => reconnectClient.realtime.subscribeWithReconnect("p1", "updates", { maxAttempts: 51 }),
  TypeError
);
console.log("BalaBase realtime reconnect bounds tests passed.");


// Cross-phase SDK preflight contracts mirror the server's bounded inputs.
const beforeInvalidBatch = requests.length;
assert.throws(() => client.database.batch("p1", []), TypeError);
assert.throws(() => client.database.batch("p1", Array.from({ length: 51 }, () => ({ type: "delete", collectionId: "c1", recordId: "r1" }))), TypeError);
assert.throws(() => client.database.batch("p1", [{ type: "update", collectionId: "c1" }]), TypeError);
assert.equal(requests.length, beforeInvalidBatch);
await client.database.batch("p1", [{ type: "create", collectionId: "customers", data: { name: "Ada" } }, { type: "update", collectionId: "customers", recordId: "r1", data: { active: true } }]);
assert.equal(JSON.parse(requests.at(-1).options.body).operations.length, 2);
const beforeOversizedUpload = requests.length;
assert.throws(() => client.storage.uploadFile("p1", "large.bin", new Uint8Array(10 * 1024 * 1024 + 1)), TypeError);
assert.equal(requests.length, beforeOversizedUpload);
const beforeInvalidRealtime = realtimeRequests.length;
assert.throws(() => realtimeClient.realtime.publish("p1", "updates", { value: "x".repeat(64 * 1024) }), TypeError);
assert.throws(() => realtimeClient.realtime.publish("p1", "updates", {}, "bad event type"), TypeError);
assert.equal(realtimeRequests.length, beforeInvalidRealtime);
const conversationRequests = [];
const conversationClient = new BalaBaseClient({ baseUrl: "https://api.balabase.example", apiKey, fetchImpl: async (url, options) => { conversationRequests.push({ url, options }); return new Response(JSON.stringify({ success: true, answer: "Transactions group writes." }), { status: 200, headers: { "content-type": "application/json" } }); } });
const conversation = [{ role: "user", content: "What is a transaction?" }, { role: "assistant", content: "A transaction groups operations." }, { role: "user", content: "Why use one?" }];
await conversationClient.ai.generateConversation("p1", conversation, { provider: "openai-compatible", model: "balabase-free-chat" });
assert.deepEqual(JSON.parse(conversationRequests[0].options.body), { provider: "openai-compatible", model: "balabase-free-chat", messages: conversation });
assert.equal(conversationRequests[0].options.headers.get("authorization"), `Bearer ${apiKey}`);
assert.throws(() => conversationClient.ai.generateConversation("p1", [{ role: "tool", content: "not allowed" }]), TypeError);
assert.throws(() => conversationClient.ai.generate("p1", { prompt: "x", messages: conversation }), TypeError);
const healthClient = new BalaBaseClient({ baseUrl: "https://api.balabase.example", apiKey, fetchImpl: async (url, options) => { assert.equal(url, "https://api.balabase.example/health"); assert.equal(options.method, "GET"); return new Response(JSON.stringify({ success: true, status: "operational", readiness: { healthy: true, status: "ready", services: [] } }), { status: 200, headers: { "content-type": "application/json" } }); } });
assert.equal((await healthClient.health.getStatus()).status, "operational");
assert.equal((await healthClient.health.getReadiness()).status, "ready");
console.log("BalaBase cross-phase SDK contract tests passed.");

// Optional data contract enforcement is exposed by the SDK without changing default writes.
await client.database.createRecord("p1", "customers", { email: "person@example.test" }, { contractId: "contract/one" });
assert.equal(requests.at(-1).url, "https://api.balabase.example/api/database/projects/p1/collections/customers/records?contractId=contract%2Fone");
await client.database.updateRecord("p1", "customers", "record-1", { email: "updated@example.test" }, { contractId: "contract-1" });
assert.equal(requests.at(-1).url, "https://api.balabase.example/api/database/projects/p1/collections/customers/records/record-1?contractId=contract-1");

console.log("BalaBase SDK data contract enforcement tests passed.");


// All SDK convenience APIs accept the same AbortSignal and timeout options.
const unifiedController = new AbortController();
const unifiedOptions = { signal: unifiedController.signal, timeoutMs: 4321 };
const unifiedStart = requests.length;
await client.database.listCollections("p1", unifiedOptions);
await client.database.createCollection("p1", { name: "events" }, unifiedOptions);
await client.database.listRecords("p1", "events", unifiedOptions);
await client.database.getRecord("p1", "events", "r1", unifiedOptions);
await client.database.createRecord("p1", "events", { ok: true }, { ...unifiedOptions, contractId: "contract-1" });
await client.database.updateRecord("p1", "events", "r1", { ok: false }, { ...unifiedOptions, contractId: "contract-1" });
await client.database.deleteRecord("p1", "events", "r1", unifiedOptions);
await client.storage.getQuota("p1", unifiedOptions);
await client.storage.listFiles("p1", unifiedOptions);
await client.storage.uploadFile("p1", "note.txt", "safe", "text/plain", unifiedOptions);
await client.storage.downloadFile("p1", "file-1", unifiedOptions);
await client.storage.deleteFile("p1", "file-1", unifiedOptions);
await client.ai.getDailyUsage("p1", unifiedOptions);
await client.realtime.publish("p1", "events", { ok: true }, "created", unifiedOptions);
for (const request of requests.slice(unifiedStart)) {
  assert.ok(request.options.signal instanceof AbortSignal);
  assert.equal(request.options.signal.aborted, false);
  assert.equal(request.options.headers.get("authorization"), `Bearer ${apiKey}`);
}
assert.match(requests[unifiedStart + 4].url, /contractId=contract-1$/);
assert.match(requests[unifiedStart + 5].url, /contractId=contract-1$/);

// Verify external cancellation while requests are still in flight. The SDK
// intentionally forwards cancellation through its own timeout controller.
const cancellationController = new AbortController();
const cancellationSignals = [];
const cancellationClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async (_url, options) => {
    cancellationSignals.push(options.signal);
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        options.signal.removeEventListener("abort", onAbort);
        const error = new Error("Request aborted.");
        error.name = "AbortError";
        reject(error);
      };
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener("abort", onAbort, { once: true });
    });
  }
});
const pendingCancellations = [
  cancellationClient.database.listCollections("p1", { signal: cancellationController.signal }),
  cancellationClient.database.listRecords("p1", "events", { signal: cancellationController.signal }),
  cancellationClient.storage.listFiles("p1", { signal: cancellationController.signal }),
  cancellationClient.ai.getDailyUsage("p1", { signal: cancellationController.signal }),
  cancellationClient.realtime.publish("p1", "events", { ok: true }, "created", { signal: cancellationController.signal })
];
const cancellationResults = Promise.allSettled(pendingCancellations);
await new Promise(resolve => setImmediate(resolve));
cancellationController.abort();
const cancellationOutcomes = await cancellationResults;
assert.equal(cancellationOutcomes.length, 5);
assert.ok(cancellationOutcomes.every(result => result.status === "rejected"));
assert.equal(cancellationSignals.length, 5);
assert.ok(cancellationSignals.every(signal => signal.aborted));
