# BalaBase Phase 2 — Production Configuration Runbook

Status: PREPARATION ONLY — NO PRODUCTION PROVIDERS OR SECRETS ARE CONFIGURED BY THIS REPOSITORY

This runbook describes the host-owned configuration required to activate Phase 2 integrations. Do not commit credentials, private keys, connection strings, or provider configuration containing secrets. Do not apply production changes without the project owner's explicit authorization.

## 1. Trusted email delivery

Provide an absolute path in `BALABASE_EMAIL_DELIVERY_MODULE` to a trusted ESM module exporting `createEmailDelivery()`. The factory returns an object implementing the delivery methods actually enabled:

- `sendEmailVerification({ email, token, expiresAt })`
- `sendPasswordReset({ email, token, expiresAt })`
- `sendSecurityNotification({ email, eventType, occurredAt })`
- Optional `close()`

Store provider credentials in the host secret manager and read them inside the module. Never place secrets in the module source or logs.

Before enabling verified-email enforcement:
1. Test delivery to controlled addresses.
2. Verify links are single-use and expire.
3. Verify provider failures do not disclose account existence.
4. Verify bounce, abuse, quota, and provider-outage handling.
5. Set `BALABASE_REQUIRE_VERIFIED_EMAIL=true` only after delivery works.

The server fails startup if verified-email enforcement is enabled without a trusted verification delivery method.

## 2. MFA encryption key

Provision `BALABASE_MFA_ENCRYPTION_KEY` through the host secret manager as exactly 64 hexadecimal characters (32 bytes). Do not generate it in application startup, commit it, print it, or reuse it across unrelated environments. Document a secure rotation and recovery process before enabling MFA.

Verify that backups and replacement-host recovery can access the same authorized key without exposing it in backup artifacts.

## 3. Shared PostgreSQL authentication rate limiting

Configure both:
- `BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE`: absolute path to a trusted ESM module exporting `createPool({ connectionString })`.
- `BALABASE_POSTGRES_RATE_LIMIT_URL`: PostgreSQL connection string from the host secret manager.

The returned pool must implement `query(sql, parameters)` and `end()`. The server initializes the limiter table and checks connectivity before listening. Partial configuration or startup failure is fatal; it does not silently fall back to per-host SQLite.

Deployment validation must use at least two application instances sharing the same PostgreSQL database. Exercise simultaneous login, registration, refresh, and recovery requests and verify that limits are shared across instances. Also test database loss, reconnection, fail-closed behavior, connection-pool exhaustion, and graceful shutdown.

## 4. Trusted reverse proxies

Set `BALABASE_TRUSTED_PROXY_CIDRS` only to proxy addresses or CIDR ranges controlled by the deployment. The server ignores forwarded headers unless the socket peer belongs to this explicit list. It walks a validated `X-Forwarded-For` chain from right to left.

Do not trust broad public ranges. Confirm the proxy overwrites or appends client addresses correctly and blocks direct public access to the application port.

## 5. External immutable audit anchoring

Configure `BALABASE_SECURITY_AUDIT_ANCHOR_MODULE` as an absolute path to a trusted ESM module exporting `createSecurityAuditAnchorStore()`. The returned store must implement atomic create-only `appendImmutableAnchor({ sequenceNumber, eventHash })`, `getImmutableAnchor(sequenceNumber)`, and `getLatestImmutableAnchor()`; optional `close()` is supported.

Set `BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS` between 60000 and 86400000; default is 60000 (one minute). Validate:
- Create-only semantics under concurrent writers.
- Read-after-write verification.
- Retention lock/immutability policy controlled independently from the application host.
- Credential isolation and rotation.
- Monitoring and alerting on anchor failure and overdue unanchored events.
- Provider backup/recovery and replacement-host verification.

A module that merely stores anchors in the same application database is not independent immutable evidence.

## 6. Deployment commit identity

Set `BALABASE_COMMIT_SHA` to the exact 40-character Git commit SHA being deployed. The server also recognizes the platform-provided `RENDER_GIT_COMMIT` and `GITHUB_SHA` values when the explicit setting is absent. The value is exposed as `deployment.commitSha` in `GET /health`; malformed configured values stop startup. The staging smoke and authenticated E2E checks compare this value with the expected candidate commit before sending credentials or creating test resources.

## 7. Readiness and controlled rollout

Before rollout, verify:
- `GET /health` reports all authentication databases healthy.
- Email delivery is configured and tested before verified-email enforcement is enabled.
- MFA encryption key is provisioned before MFA is enabled.
- PostgreSQL rate limiting is shared across instances.
- External audit anchoring is configured and verified.
- Trusted proxy CIDRs match the real network topology.
- The exact candidate commit has a successful full CI run.
- A qualified independent security reviewer has signed the review package for that exact commit.
- Cross-store migration and restore tests are complete.

Do not deploy, change production secrets, or incur infrastructure costs as part of this preparation. Production activation requires explicit authorization and recorded evidence.
