# BalaBase Phase 2 — Independent Authentication and Identity

Status: IN PROGRESS
Base branch: main
Working branch: phase2/independent-authentication

## Objective

Deliver an independently operated authentication and identity system. Phase 2 builds on the existing registration, password hashing, login, session, logout, password-reset, and trusted-session foundations. Existing security boundaries must remain fail-closed.

## Scope

1. Registration and account lifecycle
   - Normalize and uniquely identify accounts. The HTTP registration endpoint returns the same generic status/body for new and already-registered addresses; password hashing occurs before the duplicate lookup so the dominant work does not reveal account existence.
   - Verify email ownership using expiring, single-use, hashed challenges.
   - Expose verification persistence in authentication and server health checks.
   - Support an explicit `requireVerifiedEmail` login policy; compatibility default remains disabled until delivery is configured.
   - Prevent verification replay and avoid account-enumeration leaks.
2. Password and credential security
   - Preserve the current scrypt password-hash format during migration.
   - Support safe password changes and reset completion.
   - Revoke affected sessions after credential changes and recovery.
3. Sessions and tokens
   - Define explicit session/device lifecycle and revocation.
   - Rotating, hashed refresh tokens have persistent storage, atomic rotation, replay/family revocation, HTTP-only cookie delivery, and a refresh endpoint that creates a replacement 15-minute opaque server-side access session. Access credentials are 15-minute opaque server-side sessions; validation also caps the effective lifetime of legacy persisted sessions at 15 minutes, refresh credentials rotate for a 30-day family. This is a proprietary session protocol, not standards-based OAuth/OIDC.
   - Keep raw secrets out of persistent storage and logs. Login performs the same scrypt verification work for unknown addresses using a fixed dummy hash, reducing the obvious account-existence timing signal. Trusted session validation now checks the current account status on every authentication, rejects disabled/missing accounts, and fails closed with HTTP-level verification failure if the user store is unavailable.
4. Multi-factor authentication
   - TOTP enrollment, confirmation, verification, recovery codes, and disablement are integrated into authenticated HTTP routes. Enrollment activation is single-winner at the storage layer, preventing concurrent confirmations from replacing a previously issued recovery-code set. MFA-enabled accounts must provide a valid TOTP or unused recovery code during password login. Secrets use AES-256-GCM and require explicit `BALABASE_MFA_ENCRYPTION_KEY` (64 hexadecimal characters); without it, MFA remains unavailable.
   - Encrypt TOTP secrets at rest using an externally supplied key; never invent or silently generate a production key.
   - MFA enrollment and management routes now require the account password to be re-entered; disabling MFA additionally requires a valid current TOTP or unused recovery code. Every service-level disable entry point delegates to the revocation-required flow, so the legacy method cannot remove MFA credentials without refresh-token and access-session revocation.
5. Account recovery and protection
   - Add single-use, expiring recovery challenges.
   - Authentication rate limits now use atomic, persistent SQLite windows (configurable with `BALABASE_RATE_LIMIT_DATABASE_PATH`) and normalize query strings before policy matching. Storage errors fail closed with HTTP 503 rather than allowing the authentication handler to run. A shared SQLite file can coordinate local processes; multi-host deployments require the shared PostgreSQL limiter. The HTTP server now supports an operator-supplied PostgreSQL pool module using BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE (absolute path to a trusted ESM module exporting createPool({ connectionString })) and BALABASE_POSTGRES_RATE_LIMIT_URL. When both are configured, startup creates the shared PostgreSQL table and verifies connectivity before listening; partial configuration or database failure stops startup rather than silently falling back to per-host SQLite. The server closes the host-created pool during graceful shutdown. When neither setting is configured, the existing persistent SQLite limiter remains active. By default, client identity uses only the socket peer and ignores forwarded headers. Deployments behind a reverse proxy may set `BALABASE_TRUSTED_PROXY_CIDRS` to explicit comma-separated IPv4/IPv6 addresses or CIDRs; only requests from those trusted peers may use a validated right-to-left `X-Forwarded-For` chain. Invalid chains fall back to the socket peer. A persistent allowlisted security-audit store records registration, account disable/reactivation, successful email verification, login/logout, MFA changes, refresh rotations, and password-reset completion without accepting secret fields. Failed-login, password-change, refresh-replay, and session-revocation events are now recorded; external anchoring is now supported through an operator-supplied immutable provider module. The local audit store chains event hashes and verifies sequence continuity, event contents, and predecessor hashes. The external-anchor coordinator checkpoints the local chain into a host-supplied create-only immutable provider, reads checkpoints back, detects truncation through the anchored sequence, reports unanchored tail events, and resolves concurrent identical anchor attempts. The server now loads the trusted provider module, schedules periodic anchoring, exposes anchor verification in readiness, fails readiness when verification fails or the unanchored tail remains beyond two configured anchor intervals, and closes the provider during graceful shutdown. No external provider is configured by default, so real independent immutability and operational retention remain unproven until one is supplied and tested.
   - Notify users of sensitive account changes through a pluggable delivery interface.
6. API and operations
   - Version authentication endpoints and validate all inputs.
   - Keep response shapes consistent and avoid exposing credential or token material.
   - Add readiness checks, migration safety, documentation, and integration tests.

## Existing foundations found on main

- `src/security/authentication.js`: scrypt password hashing and opaque random session tokens.
- `src/security/registration-service.js`: registration and email normalization.
- `src/security/login-service.js`: password login and session creation.
- `src/security/session-manager.js` and `sqlite-session-store.js`: hashed-token session persistence and revocation.
- `src/security/password-reset-service.js` and `password-reset-store.js`: password-reset foundation.
- `src/security/sqlite-user-store.js`: user records include an email-verification timestamp and a verification update method.
- `src/api/auth-routes.js`: current HTTP authentication integration.

## Critical gaps to verify and close

- Production email-delivery adapter and explicit deployment configuration.
- Enable and validate verified-email enforcement in production after delivery is configured.
- MFA crypto, encrypted-secret persistence, authenticated enrollment/disable routes, login enforcement, recovery-code consumption, and replay-counter protection are implemented. Host must securely provision `BALABASE_MFA_ENCRYPTION_KEY` before enabling MFA.
- Refresh-token hash persistence, atomic rotation, replay detection, family-wide revocation, and HTTP-only refresh-cookie routes are integrated. Browser clients must call `POST /api/auth/refresh` with the refresh cookie; refresh token values are never returned in JSON.
- Confirm refresh-token cookie rotation, replay detection, family revocation, and session invalidation under concurrency. Refresh-token families are bound to the stable device-session ID across rotation, and targeted device revocation invalidates the associated refresh family plus any legacy unbound refresh credentials for that user, preventing pre-migration tokens from creating a replacement session after revocation. A separate-Node-process test races the same refresh token through independent authentication-system instances and SQLite connections, verifies replay detection, and checks that containment leaves no active refresh credentials or access sessions. Refresh renewal also places user lookup, prior-session revocation, replacement-session creation, and token binding inside one compensation boundary; a user-store failure revokes the newly rotated credential, while inactive accounts trigger access-session and refresh-token revocation. This is compensating behavior across independent stores, not a distributed atomic transaction or multi-host PostgreSQL deployment proof.
- Password-reset routes are enabled only when the host supplies a trusted `passwordResetDelivery` adapter to the authentication system. Completion consumes one-time reset tokens, revokes refresh-token families and access sessions, invalidates all outstanding reset challenges, and only then commits the new password. Both password-reset and authenticated password-change services now refuse construction without a refresh-token revocation dependency. They revoke long-lived refresh-token families before revoking short-lived access sessions, invalidate every outstanding reset challenge when reset delivery is enabled, and only then update the credential. Failure-injection tests verify that refresh-store, session-store, or reset-token invalidation failures preserve the old password. Failure-injection tests verify that refresh-store failure leaves existing access sessions untouched and the old password unchanged, while session-store failure leaves refresh families revoked and the old password unchanged. The production server accepts an operator-supplied trusted ESM email adapter through BALABASE_EMAIL_DELIVERY_MODULE (absolute path; exports createEmailDelivery()). The adapter may implement sendEmailVerification, sendPasswordReset, and sendSecurityNotification. The server enables only the corresponding capabilities actually provided. If BALABASE_REQUIRE_VERIFIED_EMAIL=true, startup fails unless sendEmailVerification is available. No provider is configured by default; provider credentials must be supplied securely through the host environment, and actual delivery/abuse monitoring must be tested before production acceptance.
- Security notifications now have an optional host-supplied delivery adapter and are emitted for password reset/change, MFA enrollment/disablement, session revocation, and refresh replay. Production delivery remains unconfigured until the host supplies a trusted provider. Refresh-token rotation, security-audit writes, and device-session revocation have concurrency tests across independent SQLite connections. The separate-process refresh test verifies the local multi-process SQLite race path, not a distributed atomic transaction or multi-host PostgreSQL deployment. Migration/restore compatibility evidence remains outstanding. External audit anchoring now has a provider contract, loader, scheduled runtime, readiness integration, and tests; a real independently administered provider and its retention/immutability operations remain outstanding. Independent security review also remains outstanding.
- Login and refresh credentials are not sent to the client until the corresponding success audit event is persisted. If audit persistence fails after credential creation, the route attempts to revoke the newly created refresh credential and access session, clears cookies, and returns an error; a failure-injection test covers login cleanup.
- Security audit records now use a SHA-256 hash chain with monotonic sequence numbers and a verification method. Tests cover event modification, sequence deletion, persistence across restart, migration of pre-chain records, and concurrent writes from independent worker-thread SQLite connections. The external anchor coordinator, provider loader, scheduled runtime, and authentication-system injection path have tests for immutable checkpoint persistence, idempotency, concurrent writers, checkpoint mismatch, anchored-tail truncation, loader validation, overlapping schedule coalescing, provider failure, and readiness behavior. These tests use a contract-compatible test adapter; a real independently administered provider, retention/immutability policy, credentials, monitoring, and operational verification are still required for production acceptance.
- Registration responses are now identical for new and duplicate email addresses, duplicate registration performs the password-hashing work, and unknown-account login performs dummy scrypt verification. API tests cover duplicate-response equivalence; broader production timing behavior still needs load testing. CSRF/origin checks, rate-limit behavior, and concurrent-request tests remain part of the acceptance suite.
- Cross-store migration, schema upgrades, and backup/restore compatibility. Legacy session and refresh-token schema upgrades have data-preservation tests. Pre-device sessions receive stable UUIDs during migration so they can be listed and revoked; pre-session-binding refresh credentials remain usable but are revoked as a user-level fallback when a device session is revoked. An end-to-end fixture opens one authentication system over legacy user/session/refresh databases, verifies the old access session remains usable, rotates the legacy refresh credential, and confirms the upgraded columns and records. A quiesced multi-store snapshot/restore integration test now uses SQLite `VACUUM INTO` for the user, session, project, refresh-token, audit, password-reset, email-verification, and MFA databases, then verifies restored sessions, refresh rotation, pending MFA state, email verification, password reset, and audit-chain integrity. This proves the tested quiesced local restore path only; atomic snapshots during concurrent writes, production backup retention, replacement-host recovery, and measured RPO/RTO drills remain outstanding.

## Account disable and reactivation lifecycle

- The trusted backend exposes `authenticationSystem.accountLifecycle.disableAccount(userId)` and `enableAccount(userId)` for internal administrative workflows. No unauthenticated public account-admin route is added.
- Disablement changes account status to `disabled` first, so trusted session authentication and refresh renewal reject the account immediately; it then revokes all refresh families, access sessions, and outstanding password-reset challenges. If a credential store is unavailable, the account remains disabled.
- Reactivation revokes all prior refresh families, sessions, and outstanding password-reset challenges before changing status to `active`. If any revocation or reset-token invalidation fails, the account remains disabled. If the reactivation audit event cannot be persisted, the service rolls the status back to disabled.
- Lifecycle operations emit allowlisted `auth.account.disabled` and `auth.account.enabled` audit events. Failure-injection tests cover revocation and audit-store failures.

## Trusted email delivery provider configuration

- Set BALABASE_EMAIL_DELIVERY_MODULE to an absolute path for a trusted host-owned ESM module exporting async createEmailDelivery().
- The returned object may implement sendEmailVerification({ email, token, expiresAt }), sendPasswordReset({ email, token, expiresAt }), and sendSecurityNotification({ email, eventType, occurredAt }). Implement only the methods supported by the chosen provider.
- The provider module reads its credentials from the host's secret environment; do not pass credentials through source files, commit them, or log them.
- The server only enables features for methods that are present. Setting BALABASE_REQUIRE_VERIFIED_EMAIL=true without sendEmailVerification makes startup fail closed rather than allowing unverified accounts to enter a broken workflow.
- The host provider is closed during graceful server shutdown when it exposes close(). No email provider or secret is configured by this repository by default.

## PostgreSQL authentication rate-limit runtime configuration

- Set BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE to an absolute path for a trusted host-owned ESM module that exports async createPool({ connectionString }).
- Set BALABASE_POSTGRES_RATE_LIMIT_URL to the PostgreSQL connection string. Keep credentials in the deployment secret manager; do not commit them.
- The host module must return a PostgreSQL-compatible pool implementing query(sql, parameters) and end(). The server owns the pool returned by this factory and closes it on graceful shutdown.
- The server initializes the limiter table and checks connectivity before accepting traffic. If either setting is missing while the other is supplied, or PostgreSQL initialization fails, startup fails closed.
- If neither setting is supplied, local SQLite remains the default. The adapter's real PostgreSQL concurrency and expiry tests do not by themselves prove a multi-host production deployment; that deployment must be configured and exercised separately.

## Trusted reverse-proxy configuration

- Set `BALABASE_TRUSTED_PROXY_CIDRS` to comma-separated proxy IP addresses or CIDR ranges (IPv4 and IPv6 are supported).
- The server never trusts `X-Forwarded-For` from an untrusted socket peer. For a trusted proxy, it walks the forwarded chain from right to left and selects the first untrusted address.
- Malformed, oversized, or excessively long forwarded chains fall back to the socket peer rather than accepting an ambiguous client identity.
- Only include proxy networks you control. An overly broad trusted range allows clients within that range to influence their rate-limit identity.

## External security-audit anchor provider contract

- Set `BALABASE_SECURITY_AUDIT_ANCHOR_MODULE` to an absolute path for a trusted host-owned ESM module exporting async `createSecurityAuditAnchorStore()`.
- The returned provider must implement `appendImmutableAnchor({ sequenceNumber, eventHash })` as an atomic create-only operation, `getImmutableAnchor(sequenceNumber)`, and `getLatestImmutableAnchor()`; it may expose `close()`.
- Set `BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS` to an integer from 60000 to 86400000; default is 60000 (one minute).
- The server verifies the local hash chain before writing, reads back every checkpoint before reporting success, rejects conflicting immutable checkpoints, coalesces overlapping scheduled writes, exposes verification and unanchored-event count in `/health`, fails readiness when an unanchored tail remains beyond two configured anchor intervals, and closes the runtime/provider during graceful shutdown.
- When an external provider is configured and audit events exist, readiness requires verified anchored history and fails if the unanchored tail persists beyond two configured intervals. Fresh unanchored events are reported while the last successful anchor remains within that bounded grace window, avoiding an availability flap on every new audit event. With no audit events, readiness reports the no-events state without failing.
- Production acceptance requires an independently administered provider with documented retention/immutability controls, secure credentials, alerting, backup/recovery, and a tested schedule. The in-memory test adapter is not production evidence.

## Implemented HTTP additions

- `POST /api/auth/register` — returns a generic HTTP 202 response without exposing whether an email address was already registered.
- `POST /api/auth/mfa/enrollment` — authenticated TOTP enrollment start.
- `POST /api/auth/mfa/confirm` — authenticated enrollment confirmation; recovery codes are returned once.
- `POST /api/auth/mfa/disable` — requires an existing second factor.
- `POST /api/auth/refresh` — rotates the HTTP-only refresh cookie.
- `POST /api/auth/password/change` — requires the current password and, for MFA-enabled accounts, a valid second factor; revokes all sessions and refresh-token families.
- `POST /api/auth/password-reset/request` and `/confirm` — available only when a trusted reset-delivery adapter is injected.
- Existing `/api/auth/sessions` routes list sessions and revoke a session owned by the authenticated user. Device metadata is persisted and each refresh-token family is bound to its device session.
- `GET /api/auth/security-events` returns the authenticated account's recent security audit history only.
- Security notifications use an optional `securityNotificationDelivery.sendSecurityNotification({ email, eventType, occurredAt })` adapter. Only allowlisted event names and minimal account-event metadata are sent; provider failures do not undo the security action.

## External acceptance packages

- [Production configuration runbook](./PHASE2-PRODUCTION-CONFIGURATION-RUNBOOK.md) — host-owned email, MFA key, PostgreSQL, proxy, and immutable audit provider setup. No provider secrets or production configuration are committed.
- [Independent security review package](./PHASE2-INDEPENDENT-SECURITY-REVIEW.md) — exact-commit review scope, findings format, and required sign-off. It is a preparation template, not a completed review.

## Engineering rules

- Inspect existing source and tests before every change; edit existing files rather than duplicating them.
- Work across more than 100 relevant source, test, workflow, and documentation files per major step where the actual dependency graph requires it. Do not pad the change set with unrelated or cosmetic edits merely to reach a count.
- Each implementation batch must have complete tests and compatibility checks before it is described as complete.
- Preserve existing public interfaces unless a tested migration path is provided.
- Never store raw passwords, session tokens, refresh tokens, verification tokens, MFA recovery codes, or reset tokens.
- Never log secrets. Fail closed when cryptographic keys, persistence, or trusted identity context are unavailable.
- Do not enable production MFA or token signing without explicit, securely managed configuration.
- No paid infrastructure, production deployment, PR merge, or destructive migration without explicit authorization.

## Acceptance criteria

Phase 2 is complete only when registration, email verification, password login, MFA, access/refresh-token lifecycle, password reset, account recovery, session/device revocation, audit events, rate limiting, and migration/restore behavior pass unit, integration, concurrency, and security tests on the exact final commit. Production email delivery, verified-email enforcement, securely provisioned MFA encryption keys, shared PostgreSQL rate limiting under multi-instance load, and an independently administered immutable audit provider must be configured and exercised in the target deployment. A qualified independent security review must examine the exact final commit and documented scope. These external operational and review gates cannot be satisfied by local mocks or CI alone.

- Device-session deletion is now tested under two simultaneous independent SQLite connections; exactly one worker can revoke the session. This verifies the store-level revocation race, not atomic coordination across the separate session and refresh-token databases.


- A PostgreSQL-backed fixed-window rate-limit adapter uses SHA-256 client-key hashes and one atomic `INSERT ... ON CONFLICT` statement to serialize counter updates across application instances sharing the same PostgreSQL database. The HTTP server now loads a trusted host-owned pool module, requires both module and connection URL together, initializes and checks the shared limiter before listening, fails startup rather than falling back to per-host SQLite on partial configuration or connection failure, and closes the pool during graceful shutdown.
- The authentication rate-limit middleware and HTTP server support awaited asynchronous limiters and fail closed with HTTP 503 when the limiter store is unavailable. The dedicated PostgreSQL 16 GitHub Actions service runs an integration test using two independent adapter instances and 32 simultaneous requests; it verifies exactly five requests are admitted in a five-request window and that an expired window resets correctly. This is genuine CI database/concurrency evidence, not a production deployment or a multi-host application rollout.
- Production distributed-rate-limit acceptance remains open until a host-owned PostgreSQL pool is configured in a real deployment and deployment-level multi-instance behavior is validated.


## Phone-number accounts

The account store and HTTP registration/login surface now accept either an email address or a phone number in international E.164 format. Email is optional for phone-only accounts. Numbers are normalized by removing common separators and must include a country calling code (for example, `+256700000000`); local numbers without a country code are rejected rather than guessed. A single account may hold both contact identifiers.

The SQLite schema migration is transactional and preserves existing account IDs, email addresses, password hashes, statuses and timestamps. Partial unique indexes enforce uniqueness for supplied email and phone identifiers. Public user records do not expose password hashes.

Phone-only accounts are currently marked unverified. No SMS provider is configured or activated by this change. Phone ownership verification, SMS delivery, phone-based recovery and production acceptance remain blocked until a trusted SMS adapter and a rate-limited, expiring, single-use OTP flow are implemented and tested. Do not treat an unverified phone number as proof of ownership.
