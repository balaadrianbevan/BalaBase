# BalaBase: parallel phase execution

**Status:** active engineering programme  
**Branch:** `integration/all-phases-parallel`  
**Base:** Phase 2 head `bffb276fb4fc0f33f60b0908d3fde7160c10267a`

This programme advances the ten product phases through shared, independently testable foundations. Parallel work does not mean bypassing dependency gates: security, persistence, and API contracts must be verified before dependent services are enabled.

## Workstreams and acceptance gates

| Phase | Workstream | Existing foundation observed | Remaining acceptance evidence |
|---|---|---|---|
| 1 | Database engine and reliability | SQLite storage, sharding/migration controls, backup and recovery tests | Reproducible durable remote backup, measured restore on a replacement host, CI and recovery SLO evidence |
| 2 | Authentication | Registration, verification, sessions, refresh, password reset, MFA and audit modules | Live verified email, external PostgreSQL/R2 checks, staging E2E and independent review |
| 3 | Authorization and security | Trusted security contexts, project membership/permissions, rate limits, audit and owner-only API-key management | Cross-route API-key boundary tests, independent review and production key-rotation operations |
| 4 | File storage | Authenticated project file API, quotas, integrity and reconciliation | Remote object provider, lifecycle/retention controls, multi-instance consistency and recovery evidence |
| 5 | API gateway and developer platform | HTTP server, auth/database/project/storage routes, v1 contract, project-scoped API credentials, scopes, revocation and persisted usage summaries | Usage aggregation/retention policy, SDK, published schemas and compatibility guarantees |
| 6 | Realtime services | No realtime route/runtime was identified in the inspected server routing inventory | Authenticated connection lifecycle, project authorization, delivery guarantees, backpressure and reconnect tests |
| 7 | Compute and functions | Function manifest policy and durable SQLite job metadata queue with atomic leases/retries; no user code execution | Sandboxed worker, resource isolation, secrets injection, scheduling/cron and abuse controls |
| 8 | Hosting and deployment | Deployment manifest policy and persistent deployment lifecycle state machine | Build/release provider, isolated workloads, executable rollback, logs and deployment verification |
| 9 | BalaAI | Provider registry and project-authorized AI request service with injected atomic quotas, timeout and output bounds | Durable shared quota store, provider integrations, API route, safety/audit controls, model-cost limits and dashboard experience |
| 10 | Infrastructure and operations | Health/readiness registry, provider preflight, audit anchoring and low-cardinality HTTP request metrics | External metrics export, alert delivery, backup monitoring, capacity forecasting and measured recovery |

The table is an engineering inventory, not a claim that the unlisted capabilities do not exist anywhere in the repository. It records what was established from the current server routing, package scripts and targeted source inspection.

### Phase 5: versioned API routing integrated

`src/api/versioned-api-router.js` now maps `/api/v1/<resource>` requests onto the existing authenticated API handlers. The HTTP server applies this mapping before route dispatch, preserves query strings, rejects malformed paths and returns 404 for unsupported versions. Because the existing handlers remain in use, their trusted session, rate-limit and project-authorization checks are not bypassed. Dedicated router tests are included in the full test suite. The path contract now rejects decoded dot-segments, encoded path separators, malformed percent escapes, control characters and double-encoded percent sequences before forwarding to existing handlers. This is initial v1 path routing; API keys, usage metering, SDKs, published schemas and compatibility guarantees remain open.


## Shared engineering work started

### Cross-phase service health registry

`src/operations/service-health-registry.js` provides a reusable readiness contract for database, authentication, storage, API, realtime, compute, hosting and AI providers:

- Parallel health checks with per-service timeouts.
- Critical and optional dependencies.
- Fail-closed readiness when a critical dependency is unhealthy.
- Sanitized status output; exception messages and connection details are never returned.
- Explicit registration and idempotent unregistration.
- Automated unit tests included in the full `npm test` sequence.

The registry is now integrated into the HTTP GET /health endpoint. The endpoint aggregates already-observed dependency results through the registry (avoiding duplicate provider I/O), reports critical readiness status and per-service health/latency, and retains the existing detailed database/provider status. The server integration test verifies the healthy dependency set and checks that readiness output does not expose credentials or connection details. This does not replace live provider verification or recovery testing.


### Phase 3 / 5: project-scoped API credentials and usage metering

The project API now supports owner-managed API keys with hashed-at-rest bearer tokens, allowlisted database/storage/realtime scopes, expiry, revocation and project isolation. Database and file-storage routes accept the scoped bearer tokens and derive the storage owner from the trusted project store rather than caller-supplied identity. Usage events are persisted per key and project; owners can query grouped daily usage through the project API. This is initial request-count metering only: retention, billing-grade reconciliation, quota enforcement and public SDKs remain open.

### Phase 4: local object storage adapter

The branch now includes an explicit local filesystem adapter implementing put, get, head, delete and list operations. It validates object keys, supports SHA-256 checksums and atomic conditional creation, uses temporary-file writes, and rejects symlinked directories during path traversal. Its runtime is opt-in and is not connected to the HTTP API. This is a development/single-host provider, not replicated production object storage; remote durability, multi-host consistency, API authorization and restore integration remain open gates. Both adapter test files are included in the full npm test sequence.

## Additional cross-phase hardening delivered

The current batch also tightens existing contracts across Phases 3, 6, 7, 8 and 9:

- **Phase 4 — local object storage:** object reads and metadata checks now open regular files without following symlinks, closing a local path-redirection gap; regression coverage verifies symlinked object files are rejected.
- **Phase 1 / 10 — backup health reporting:** verifier exception messages are no longer copied into health results, preventing filesystem paths and provider details from leaking through operational status output; a regression test covers the redaction.
- **Phase 3 / 9 — AI provider lifecycle:** provider registration rejects unknown and symbol-keyed options. Unregistration now remains effective after providers are enabled or disabled; previously the immutable registry entry replacement could make the original unregister callback stale.
- **Phase 3 / 6 — realtime authorization:** project identifiers are validated and normalized before the trusted project-authorization call. Invalid identifiers are rejected before authorization is invoked.
- **Phase 7 — function manifests:** declarations must be plain records; unsupported symbol fields and custom-prototype objects are rejected. This remains manifest validation only, not a code execution sandbox.
- **Phase 8 — deployment manifests:** declarations must be plain records; unsupported symbol fields and custom-prototype objects are rejected. Region labels cannot begin or end with a hyphen or use malformed repeated separators.

Regression tests for these cases are included in the existing phase-specific test files and already participate in the full `npm test` command. These changes do not enable AI providers, execute user code, deploy workloads, or create external resources.

### Phase 7: durable function job metadata queue

`src/functions/sqlite-function-job-queue.js` adds a SQLite-backed queue for function-job metadata. It provides atomic claims under write transactions, bounded leases, lease-token ownership checks, retry scheduling, expiry recovery, attempt limits, payload/result size limits and project foreign-key isolation. It deliberately does not load or execute customer code. A sandboxed execution worker, resource isolation, secret injection, scheduling/cron and abuse controls remain required before user functions can run.

### Phase 9: project-authorized AI request service

`src/ai/ai-request-service.js` adds a provider-neutral generation boundary. It requires a trusted project permission (`ai:use`), an explicitly enabled provider from the registry, and an injected atomic quota store before executing a prompt. It validates prompt/model bounds, enforces provider timeouts with abort signaling, limits returned text, and avoids logging prompt contents. Owners and editors may use the AI permission; viewers cannot. `src/ai/ai-quota-store.js` now implements the service quota contract with durable per-project daily request and character accounting, plus idempotent output usage recording. The provider and quota database are not enabled or connected to an HTTP route by default. Provider integrations, route, model-cost controls and dashboard experience remain open.

### Phase 6: authenticated realtime transport

`src/realtime/realtime-event-broker.js` provides bounded process-local event fan-out. `src/api/realtime-routes.js` exposes authenticated Server-Sent Events subscriptions and project-authorized publishing, with scoped API-key support. The server includes realtime readiness and graceful broker shutdown. This is single-instance and non-durable: no shared multi-host fan-out, replay, durable delivery or reconnect guarantee is claimed.


### Phase 3 / 5: project-scoped API credentials and JavaScript SDK

- Owner-only API key creation, listing and revocation are exposed at `/api/projects/:projectId/api-keys`.
- Keys are scoped to database, file-storage and realtime operations; only a SHA-256 token hash is persisted.
- Bearer-key authorization is enforced at the database, file-storage and realtime route boundaries. A key cannot cross its project boundary or use a missing scope.
- API-key usage is recorded in the project database and owner-only usage summaries are available at `/api/projects/:projectId/api-keys/:keyId/usage`.
- `src/sdk/balabase-client.js` supplies a JavaScript client for database and file-storage operations; it requires HTTPS except localhost development and sends credentials only in the Authorization header.
- The API key token is returned only at creation time. Store it securely; it cannot be retrieved later.
- CI coverage is included for the key store/service, database and file routes, project key-management routes and SDK. A successful run is still required before these changes are considered verified.

### Phase 6: authenticated realtime transport

The HTTP server now exposes `GET` and `POST /api/realtime/projects/:projectId/events?topic=...`. GET streams Server-Sent Events; POST publishes JSON events. Session requests pass through the trusted realtime authorization policy, while bearer keys must carry `realtime:subscribe` or `realtime:publish`. The in-process broker applies subscriber and payload bounds and is closed during graceful shutdown. It is deliberately described as **single-instance and non-durable**: it does not provide cross-host fan-out, durable queues, replay guarantees or a multi-instance consistency contract.

### Phase 7: durable function job queue foundation

The existing `src/functions/sqlite-function-job-queue.js` provides SQLite-backed invocation metadata, bounded JSON payload/result sizes, transactional worker claims, unguessable lease tokens, lease expiry recovery, bounded retries and project-scoped job listing. It stores job data only: **no user code is executed**. A sandboxed runtime, per-execution resource isolation, secret injection, scheduling policy and abuse controls remain required before function execution can be enabled.

### Phase 8: persistent deployment lifecycle contract

`src/hosting/deployment-lifecycle-store.js` persists deployment metadata and enforces an explicit queued/building/deploying/ready/failed/rollback/cancelled state machine with compare-and-set transitions. It validates full commit SHAs and bounded manifests. This records and audits lifecycle state only; it does not execute builds, provision hosts, publish applications or perform rollbacks. Those actions remain disabled pending isolated workloads and deployment-provider integration.

### Phase 9: persistent AI quota accounting

`src/ai/ai-quota-store.js` adds transactional per-project daily request/input-character/output-character accounting, idempotent request IDs, bounded request quotas and durable usage buckets. It stores aggregate usage metadata only and never stores prompts or completions. The store is compatible with the AI request service but is not enabled by default; provider integration, token/cost estimation, user-facing policy and safety enforcement remain open.

### Phase 10: low-cardinality request metrics

`src/operations/request-metrics-registry.js` aggregates request counts, server errors, status families and latency buckets using fixed route labels and bounded series cardinality. Query strings, project identifiers and request payloads are not retained. The HTTP server records completed responses and emits an aggregate snapshot during graceful shutdown. External metrics export, alert delivery and capacity forecasting remain open.

### Phase 4: S3-compatible remote object adapter

`src/storage/s3-compatible-object-storage-adapter.js` implements the object-storage provider contract through an injected S3-compatible client and command constructors. It supports conditional creation, checksum calculation/verification, object metadata, deletion, bounded paginated listing and a connection preflight. No bucket, credentials or provider is configured by default; remote durability, object-lock retention, lifecycle policies, multi-instance integration and restore evidence remain open.

## Parallel execution rules

1. Every workstream gets implementation, unit/integration tests, operational documentation and a measurable acceptance gate.
2. New endpoints must use trusted identity and project authorization; caller-supplied user IDs or roles are never authority.
3. Optional providers remain disabled until configuration and live checks pass.
4. No external billing, paid resources, production configuration changes, deployments or destructive migrations are part of this branch.
5. Do not mark a phase complete based only on code or local tests. Require the phase's live evidence and acceptance checks.
6. Keep the existing Phase 2 pull request open and unmerged; this programme is a separate draft for review.

## Immediate parallel backlog

- Phase 1/10: add recovery evidence reporting and preserve the measured backup/restore acceptance gates.
- Phase 2/3/5: complete API-key cross-route authorization and usage metering tests; add quotas, rotation and retention.
- Phase 3/5: finish SDK, schemas, compatibility guarantees and billing-grade usage reconciliation.
- Phase 4: connect provider-neutral object storage to authorized routes with explicit opt-in configuration and integration tests.
- Phase 6: connect the bounded broker to an authenticated network transport with reconnect/backpressure tests and multi-instance delivery.
- Phase 7: build and verify an isolated worker runtime around the durable queue; keep execution disabled until sandbox tests pass.
- Phase 9: implement a durable shared quota store, provider adapters and authenticated AI API/dashboard workflow.

No phase is declared complete by this document.
