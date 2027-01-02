# BalaBase API keys and JavaScript SDK

## Project API keys

Only a project owner can create, list, inspect usage for, or revoke project API keys. These management endpoints require a valid BalaBase session cookie; a project API key cannot create or manage other keys.

- `GET /api/projects/{projectId}/api-keys` — list key metadata.
- `POST /api/projects/{projectId}/api-keys` — create a key.
- `DELETE /api/projects/{projectId}/api-keys/{keyId}` — revoke a key.
- `GET /api/projects/{projectId}/api-keys/{keyId}/usage?since={unixMilliseconds}` — read usage summaries.

Create request example:

```json
{
  "name": "backend service",
  "scopes": ["database:read", "storage:write"],
  "expiresAt": 1798761600000
}
```

Supported scopes:

- `database:read`, `database:write`
- `storage:read`, `storage:write`
- `realtime:subscribe`, `realtime:publish`
- `functions:read`, `functions:invoke`
- `ai:use`

The API returns the raw `bb_live_` token once, at creation. Store it in a server-side secret manager or protected environment variable. BalaBase persists only its SHA-256 hash; the raw token cannot be retrieved later. Revoke and replace a key if it is exposed. Never put a key in browser code, a URL, a query string, or a public repository.

## Atomic database transactions

`POST /api/database/projects/{projectId}/transactions` executes 1–50 record operations (`create`, `update`, or `delete`) as one atomic write. The complete batch commits once; a missing collection/record or validation failure rolls the batch back. Owners/editors need the `record:batch-write` permission, while project API keys need `database:write`. Unsupported storage adapters fail closed with `503 TRANSACTIONS_UNAVAILABLE`.

```js
const result = await client.database.batch("PROJECT_ID", [
  { type: "create", collectionId: "customers", data: { name: "Ada" } },
  { type: "update", collectionId: "customers", recordId: "RECORD_ID", data: { active: true } }
], { timeoutMs: 10000, signal });
```


## Versioned data contract enforcement

Database record writes can opt in to a project-scoped active JSON data contract. The contract is checked before persistence; invalid data returns `422 DATA_CONTRACT_VALIDATION_FAILED`, a missing or foreign-project contract returns `404 CONTRACT_NOT_FOUND`, and an archived contract returns `409 CONTRACT_ARCHIVED`. Writes without a `contractId` retain the existing collection-field validation behavior.

```js
const created = await client.database.createRecord(
  "PROJECT_ID",
  "customers",
  { email: "person@example.test" },
  { contractId: "CONTRACT_ID" }
);

await client.database.updateRecord(
  "PROJECT_ID",
  "customers",
  "RECORD_ID",
  { email: "updated@example.test" },
  { contractId: "CONTRACT_ID" }
);

// Atomic batch create/update operations may include contractId per operation.
await client.database.batch("PROJECT_ID", [
  { type: "create", collectionId: "customers", data: { email: "person@example.test" }, contractId: "CONTRACT_ID" }
]);
```

Contract enforcement is explicitly opt-in per write. To require a contract for every write, applications must enforce that policy in their own trusted service layer until collection-level mandatory bindings are available.

## Project storage quota API

- `GET /api/storage/projects/{projectId}/quota` — returns used/reserved bytes and files, configured limits and remaining capacity. Requires `storage:read` or an authorized session with project read permission. Owner and project identifiers are not included in the response.

```js
const quota = await client.storage.getQuota("PROJECT_ID");
console.log(quota.quota.usedBytes, quota.quota.maxBytes);
```

## Function jobs API

- `POST /api/functions/projects/{projectId}/jobs` — enqueue a registered platform task; requires `functions:invoke`.
- `GET /api/functions/projects/{projectId}/jobs?limit=50` — list recent project jobs; requires `functions:read`.
- `GET /api/functions/projects/{projectId}/jobs/{jobId}` — inspect one job and its recorded result; requires `functions:read`.
- The trusted worker currently registers `platform.health-check`, `platform.project-storage-report`, and `platform.ai-provider-status`. It uses durable SQLite leases, bounded execution time, retry backoff and project-scoped realtime lifecycle events. Unknown function names remain queued and are not claimed; uploaded or customer-supplied code is never evaluated.
- The web-service worker runs only while its Render instance is active. A dedicated, independently scaled worker process and isolated customer-code runtime remain future infrastructure requirements.

```js
const queued = await client.functions.enqueue("PROJECT_ID", {
  functionName: "platform.project-storage-report", payload: {}, maxAttempts: 3
});
const job = await client.functions.waitForJob("PROJECT_ID", queued.job.id, {
  intervalMs: 1000, timeoutMs: 30000
});
const jobs = await client.functions.listJobs("PROJECT_ID", { limit: 25 });
```

## Personal AI API

- `POST /api/ai/personal/generate` — generate a personal BalaAI response using the authenticated account session; no project is required.
- Personal requests use account-scoped daily usage accounting and do not grant access to project data or project APIs.
- Send `Accept: text/event-stream` to receive incremental Server-Sent Events instead of the buffered JSON response. Events use `data: {"type":"delta","text":"..."}` for text chunks, followed by a `done` event containing request/model/usage metadata; an `error` event reports a sanitized failure. The existing JSON response remains the default.

## Project AI API

- `POST /api/ai/projects/{projectId}/generate` — generate a response using an enabled, operator-configured provider; requires `ai:use`.
- The project generation endpoint supports the same optional `Accept: text/event-stream` response format; authentication, project permission checks and usage accounting are unchanged.
- `GET /api/ai/projects/{projectId}/usage` — read daily usage for the project; project API keys also require `ai:use`.

## Bearer authentication

Send the key in the HTTP Authorization header:

```http
Authorization: Bearer bb_live_REDACTED
```

Database, file-storage, realtime, function-job and AI routes validate the project ID, token hash, revocation/expiry state and required scope on each request. A key is limited to its project and granted scopes.

## JavaScript SDK

The source entry point is `src/sdk/balabase-client.js`. The package export is `balabase/sdk` when the package is installed from a published or local package build.

```js
import { BalaBaseClient } from "balabase/sdk";

const client = new BalaBaseClient({
  baseUrl: process.env.BALABASE_API_URL,
  apiKey: process.env.BALABASE_API_KEY
});

const collections = await client.database.listCollections("PROJECT_ID");
const created = await client.database.createRecord(
  "PROJECT_ID",
  "customers",
  { name: "Ada" }
);

const files = await client.storage.listFiles("PROJECT_ID");
const answer = await client.ai.generate("PROJECT_ID", {
  provider: "openai-compatible",
  prompt: "Explain the database schema"
});
```

The SDK requires HTTPS except for localhost development, sends credentials only in the Authorization header, encodes path identifiers, and exposes structured `BalaBaseApiError` failures.

Realtime publishing and SSE subscription are also available:

```js
await client.realtime.publish("PROJECT_ID", "updates", { changed: true });

let lastEventId = null;
const stream = await client.realtime.subscribe("PROJECT_ID", "updates", {
  lastEventId, // resume after the last event ID saved by your application
  onEvent: event => {
    lastEventId = event.id;
    console.log(event.data);
  }
});

// Call when the application no longer needs the stream.
stream.close();
await stream.done;
```

 Its convenience methods cover database collections/records, file listing/upload/download/deletion, authenticated realtime event publishing/SSE subscription, function-job enqueue/list, AI generation and daily AI usage. AI generation requires an owner-created key with the `ai:use` scope and an operator-configured enabled provider.

## Realtime transport

- `GET /api/realtime/projects/{projectId}/events?topic={topic}` opens an authenticated Server-Sent Events stream.
- `POST /api/realtime/projects/{projectId}/events?topic={topic}` publishes a JSON event using `type` and `payload`.
- A subscriber can send the `Last-Event-ID` header to replay up to the most recent 500 retained events after that cursor. The SDK accepts a saved UUID cursor as `lastEventId`; save each received `event.id` if the application needs to resume after reconnecting.
- Event history is persisted in the instance's SQLite event store and is bounded by its retention policy. Live fan-out is in-process only: multiple Render instances do not share subscribers or deliver events across hosts. Replay is best-effort within retained history, not an exactly-once delivery guarantee.

Session-based subscriptions and publishes use the trusted project authorization policy. Bearer keys require `realtime:subscribe` or `realtime:publish`. The current broker is bounded and in-process. Event history is persisted per instance for bounded SSE replay, but is not shared across hosts and does not provide exactly-once delivery.

## Current limitations

The JavaScript SDK and API contracts are under active development. OpenAPI publication, generated SDKs, compatibility guarantees, remote storage, and a shared multi-instance realtime transport remain unfinished. Do not treat this draft as a production service-level guarantee.


### Automatic realtime reconnection

For applications that should reconnect after a stream closes, use the opt-in reconnecting subscription. The SDK resumes from the most recently delivered event ID, retries network errors and transient HTTP failures with bounded exponential backoff, and stops on authorization or other non-retryable client errors.

```js
const controller = new AbortController();
const stream = await client.realtime.subscribeWithReconnect("PROJECT_ID", "updates", {
  signal: controller.signal,
  maxAttempts: 10,
  initialDelayMs: 500,
  maxDelayMs: 10000,
  onEvent: event => renderUpdate(event.data),
  onReconnect: ({ attempt, lastEventId }) => {
    console.info("Realtime reconnected", { attempt, lastEventId });
  },
  onError: error => reportRealtimeError(error)
});

// Stop retries and close the active stream.
controller.abort();
await stream.done;
```

Reconnection is opt-in. The retry count and delay are bounded; the SDK does not silently clear an expired replay cursor or claim exactly-once delivery. Applications should treat replay as at-least-once and make event handlers idempotent.


### Atomic API key rotation

Project owners can rotate an active key with `POST /api/projects/{projectId}/api-keys/{keyId}/rotate`. BalaBase creates a replacement with the same scopes and original expiry, and revokes the previous key in the same SQLite write transaction. The replacement token is returned once; only its hash is stored. Applications must replace the old credential immediately. Rotation does not extend the old key's expiry or broaden its permissions.


### Atomic API key rotation

Project owners can rotate an active key with `POST /api/projects/{projectId}/api-keys/{keyId}/rotate`. BalaBase creates a replacement with the same scopes and original expiry, and revokes the previous key in the same SQLite write transaction. The replacement token is returned once; only its hash is stored. Applications must replace the old credential immediately. Rotation does not extend the old key's expiry or broaden its permissions.


## Multi-turn AI and operational readiness in the SDK

The SDK supports both the legacy single-prompt AI request and role-aware conversation messages. Conversation requests accept 1–12 non-empty `system`, `user`, or `assistant` messages with a combined 12,000-character input limit. The SDK validates this contract before sending the request:

```js
const answer = await client.ai.generateConversation("PROJECT_ID", [
  { role: "user", content: "Explain database transactions." },
  { role: "assistant", content: "They group related writes atomically." },
  { role: "user", content: "What happens if one write fails?" }
], { provider: "openai-compatible", model: "balabase-free-chat" });
```

The SDK exposes the public platform health and readiness report through `client.health.getStatus()` and `client.health.getReadiness()`. A degraded health response is surfaced as a `BalaBaseApiError` with the server's status and diagnostic payload; it is not silently treated as healthy.

Client-side preflight validation mirrors the server's 50-operation atomic database batch limit, 10 MiB file upload limit and 64 KiB realtime event payload limit. Server-side validation and authorization remain authoritative.
