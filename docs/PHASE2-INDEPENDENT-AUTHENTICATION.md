# BalaBase Phase 2 — Independent Authentication and Identity

Status: IN PROGRESS
Base branch: main
Working branch: phase2/independent-authentication

## Objective

Deliver an independently operated authentication and identity system. Phase 2 builds on the existing registration, password hashing, login, session, logout, password-reset, and trusted-session foundations. Existing security boundaries must remain fail-closed.

## Scope

1. Registration and account lifecycle
   - Normalize and uniquely identify accounts.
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
   - Add short-lived access tokens and rotating, hashed refresh tokens only with replay detection and family-wide revocation. A standalone refresh-token service/store now implements atomic rotation and family revocation; API integration and access-token issuance remain.
   - Keep raw secrets out of persistent storage and logs.
4. Multi-factor authentication
   - Add TOTP enrollment, confirmation, verification, recovery codes, and revocation. Current backend modules include AES-256-GCM encrypted secrets, one-time recovery hashes, and TOTP counter replay protection; production login integration remains a gate.
   - Encrypt TOTP secrets at rest using an externally supplied key; never invent or silently generate a production key.
   - Require recent primary authentication for sensitive MFA operations.
5. Account recovery and protection
   - Add single-use, expiring recovery challenges.
   - Add login abuse controls and security-event audit records.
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
- MFA crypto, encrypted-secret persistence, TOTP enrollment service, recovery-code consumption, and replay-counter protection are implemented as backend modules; login challenge/API integration and production key wiring remain outstanding.
- Refresh-token hash persistence, atomic rotation, replay detection, and family-wide revocation are implemented as backend modules; authentication API/client integration remains outstanding.
- Refresh-token rotation, replay detection, family revocation, and safe client delivery.
- Password-reset completion atomicity and session revocation.
- Credential-change session invalidation and security notifications.
- Account enumeration, timing, rate-limit, CSRF/origin, and concurrent-request behavior.
- Cross-store migration, schema upgrades, backup/restore compatibility, and operational documentation.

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

Phase 2 is complete only when registration, email verification, password login, MFA, access/refresh-token lifecycle, password reset, account recovery, session/device revocation, audit events, rate limiting, and migration/restore behavior pass unit, integration, concurrency, and security tests on the exact final commit. Independent security review remains a separate acceptance gate.
