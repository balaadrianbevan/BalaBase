# BalaBase — parallel phase execution

**Status:** active engineering programme  
**Branch:** `integration/all-phases-parallel`  
**Base:** `bffb276fb4fc0f33f60b0908d3fde7160c10267a`

This branch advances all ten platform phases through shared, independently testable foundations. A code implementation or passing unit test does not by itself satisfy a phase's live acceptance gate. No phase is declared complete by this document.

## Phase inventory and remaining evidence

| Phase | Current foundations | Remaining acceptance evidence |
|---|---|---|
| 1 — Database engine | SQLite storage/transactions, sharding and controlled migration, backup/restore tooling, recovery assessment, remote backup transfer/verification service and optional scheduler integration | Passing CI on the candidate commit; live durable remote primary/backup storage; verified remote backup on a real provider; timed replacement-host restore. RPO ≤15 minutes and RTO ≤60 minutes remain unproven. |
| 2 — Authentication | Registration, email-verification and password-reset modules, trusted sessions, refresh tokens, MFA and audit | Live verified email delivery, external PostgreSQL/R2 checks, authenticated staging E2E and independent review. |
| 3 — Authorization/security | Opaque trusted security contexts, project membership and role permissions, rate limits, audit, owner-managed scoped API keys | Independent security review, production key-rotation operations and full boundary review across newly exposed APIs. |
| 4 — File storage | Authenticated project file API, quotas, integrity/reconciliation, local object adapter and an injected S3-compatible adapter | Live remote-provider integration, object-lock/retention verification, authorized route integration, multi-instance consistency and restore evidence. |
| 5 — API gateway/developer platform | Versioned API routing, scoped API keys, persisted request-count usage summaries, JavaScript SDK and initial OpenAPI 3.1 contract | Route/schema parity, published compatibility guarantees, usage retention policy and billing-grade reconciliation |
| 6 — Realtime | Trusted project authorization, bounded event broker, authenticated SSE subscribe/publish routes and scoped realtime API keys | Shared multi-instance transport, durable delivery/replay, backpressure and reconnect/load tests. |
| 7 — Compute/functions | Function manifest policy and durable SQLite job queue with atomic claims, lease tokens, expiry recovery and retries | Sandboxed worker, CPU/memory/time limits, secrets isolation, scheduling and abuse controls. User code is not executed. |
| 8 — Hosting/deployment | Deployment manifest policy and persistent deployment lifecycle state machine | Build/release provider, isolated workloads, executable rollback, logs and deployment verification. |
| 9 — BalaAI | Provider registry, project-authorized request service, authenticated AI API, prompt/output bounds, timeouts and durable daily project request/character accounting | Enabled provider integrations, cost controls, safety/audit controls and dashboard. No provider is enabled by default. |
| 10 — Infrastructure/operations | Health/readiness registry, provider preflight, audit anchoring and low-cardinality HTTP request metrics | External metrics export, alert delivery, backup monitoring, capacity forecasting and measured recovery. |

## Delivered engineering foundations

### Phase 3 / 5 — project API keys and JavaScript SDK

- Owners manage keys through `GET/POST /api/projects/:projectId/api-keys` and `DELETE /api/projects/:projectId/api-keys/:keyId`. Management requires a trusted session and owner permission.
- Tokens are shown only at creation; only SHA-256 hashes are persisted.
- Allowlisted scopes cover database read/write, storage read/write and realtime subscribe/publish.
- Database, file-storage and realtime handlers validate project, expiry, revocation and scope before accepting a bearer key.
- Usage events are stored per project/key; owners can read grouped usage from `GET /api/projects/:projectId/api-keys/:keyId/usage`.
- `src/sdk/balabase-client.js` provides JavaScript methods for database collections/records and file list/upload/download/delete. It requires HTTPS except localhost and sends credentials in the Authorization header.
- Developer instructions: `docs/API-KEYS-AND-JAVASCRIPT-SDK.md`.

This is initial request-count metering, not billing-grade reconciliation. API schemas, retention and compatibility guarantees remain open.

### Phase 4 — object storage adapters

- `src/storage/local-object-storage-adapter.js` provides a development/single-host adapter with SHA-256 checksums, atomic conditional creation and symlink/path protections.
- `src/storage/s3-compatible-object-storage-adapter.js` implements the object-storage contract using an injected S3-compatible client and command constructors. It supports conditional creation, checksums, metadata, delete, paginated listing and connection preflight.
- No remote bucket, provider credentials or external service is configured by default. The adapter is not yet connected to the public file routes or backup pipeline. Remote durability, retention, multi-host consistency and recovery must be tested before production claims.

### Phase 6 — authenticated realtime

`src/api/realtime-routes.js` exposes `GET` and `POST /api/realtime/projects/:projectId/events?topic=...`. GET streams Server-Sent Events; POST publishes JSON events. Session requests pass through the trusted authorization policy; bearer keys require `realtime:subscribe` or `realtime:publish`. Per-project publishing is rate-limited with bounded in-memory tracking. The in-process broker is bounded and closes during graceful shutdown. It is single-instance and non-durable: no cross-host fan-out, replay or durable delivery is claimed.

### Phase 7 — durable function job queue and API

`src/functions/sqlite-function-job-queue.js` stores bounded invocation metadata and provides transactional worker claims, unguessable lease tokens, expiry recovery, retry scheduling and project foreign-key isolation. `src/api/function-job-routes.js` exposes authenticated, origin-checked, project-authorized `POST` job submission and `GET` job listing at `/api/functions/projects/:projectId/jobs`; editor access is limited to function invoke/read permissions. This route only queues and inspects metadata. It deliberately does not load or execute customer code. Execution stays disabled until a sandboxed worker and resource-isolation tests exist.

### Phase 8 — deployment lifecycle

`src/hosting/deployment-lifecycle-store.js` persists deployment metadata and enforces queued/building/deploying/ready/failed/rollback/cancelled transitions with compare-and-set checks. It validates full commit SHAs and bounded manifests. It records lifecycle state only; it does not run builds, provision hosts, publish applications or execute rollbacks.

### Phase 9 — authenticated AI request and quota foundations

`src/ai/ai-request-service.js` supports project-authorized generation and authenticated account-scoped personal generation. `POST /api/ai/projects/:projectId/generate` still requires trusted `ai:use` project permission; `POST /api/ai/personal/generate` requires a trusted session identity and does not require, create, or expose a project. Personal usage is isolated in an account-scoped quota namespace, and the provider receives no project context. Both paths require an explicitly enabled provider and an injected atomic quota store, bound prompts and responses, apply timeouts and abort signaling, and avoid logging prompt content. `src/ai/ai-quota-store.js` persists daily request and character accounting with idempotent request IDs and output usage recording. The provider registry starts empty, so requests fail closed until an operator explicitly registers and enables a trusted provider. Live generation and account isolation still require staging verification.

### Phase 10 — readiness and request metrics

`src/operations/service-health-registry.js` provides bounded parallel readiness checks and sanitized service status. `src/operations/request-metrics-registry.js` aggregates request counts, server errors, status families and latency buckets using fixed route labels and bounded series cardinality. It does not retain query strings, project IDs or payloads. The HTTP server records completed requests and emits an aggregate snapshot during graceful shutdown. External export and alerting remain open.

## Cross-phase security hardening

- Provider health output avoids returning raw exception messages, filesystem paths or connection details.
- Object reads reject symlinked targets and use no-follow file opens where supported.
- Realtime project identifiers and function/deployment manifests are validated before use.
- Optional providers remain disabled until explicitly configured and live-checked.
- Caller-supplied user IDs and roles are never treated as authority.

### Phase 5: initial OpenAPI contract

`docs/openapi-v1.json` publishes an OpenAPI 3.1 contract for project API-key management, database, file-storage and realtime endpoints. Its security declarations distinguish session-only key management from the required bearer scopes on data-plane operations. This is an initial contract for the currently implemented routes, not a generated SDK or a compatibility guarantee; route/schema parity and versioning policy remain open.

### Phase 1 / 4: verified remote database backup transfer

`src/storage/remote-database-backup-service.js` verifies a local SQLite backup, streams it to a remote object provider using an immutable create condition, verifies remote size and SHA-256 metadata, and restores a remote object only after explicit offline confirmation and a second local SQLite integrity/fingerprint check. The S3-compatible adapter supplies streaming file upload and atomic verified download. `DatabaseBackupScheduler` can invoke this publisher when explicitly injected, then persist the verified remote object key, size and SHA-256 receipt in the local backup manifest. The backup health monitor can independently re-check those receipts through the remote service, marks unverified remote copies as degraded, and reports missing remote copies as critical when `remoteRequired` is enabled. The retention manager refuses to orphan remote receipts and provides an asynchronous remote-aware prune path that requires confirmed object deletion; the scheduler can invoke it when explicitly injected. Remote publishing is not enabled by default; setting the backup policy's `remoteRequired` flag makes the scheduler fail closed unless a remote publisher is configured. This code path is covered with a local fake object provider; **no live remote bucket or replacement-host experiment has been performed**, so Phase 1's remote durability and RPO/RTO gates remain open.

## Execution rules and gates

1. Keep changes coherent, tested, documented and compatible with the existing API contracts.
2. Every new route must use trusted identity, project authorization, bounded input and safe error responses.
3. Do not enable user-code execution, external AI providers or remote object providers without their required security and operational gates.
4. Do not provision paid resources, alter production configuration, deploy, perform destructive migrations or merge PRs without explicit authorization.
5. Phase 1 order remains: pass CI; establish durable primary/remote backup storage; then perform a timed replacement-host restore. Keep RPO ≤15 minutes and RTO ≤60 minutes unproven until reproducible evidence demonstrates both.
6. Do not mark any phase complete from source code or unit tests alone. Require the phase's live acceptance evidence.
7. Keep PR #15 open and unmerged for review.

No phase is declared complete by this document.


## Integration branch reconciliation

This work is based directly on the current `main` commit. The integration branch is a single-parent change set; CI and operational acceptance gates remain mandatory before merge or production use.


### Phase 6: opt-in PostgreSQL shared realtime

`src/realtime/postgres-realtime-event-store.js` adds a shared PostgreSQL event
history and cross-instance `LISTEN/NOTIFY` fan-out. The realtime broker supports
asynchronous shared publication, remote event delivery with bounded duplicate
suppression, and project/topic-scoped shared replay. HTTP publishing and SSE
reconnect replay use the shared store when enabled; function-job status events
use the same path. The runtime reuses the existing authentication pool and is
disabled unless `BALABASE_REALTIME_SHARED_POSTGRES=true`. It requires an
operator-reviewed database role with permission to create the dedicated
`balabase_realtime` schema, table and index. The provider inventory reports
multi-instance delivery only when the adapter is configured. This feature has
unit-level provider and broker tests; no live multi-instance PostgreSQL
acceptance test has yet been run. Automatic LISTEN connection recovery remains
an operational limitation.
