# BalaBase Phase 2 — Independent Security Review Package

Status: PREPARATION TEMPLATE — NOT A COMPLETED REVIEW

This document prepares an independent reviewer to assess Phase 2. It is not an audit report, approval, certification, or substitute for a qualified reviewer examining the exact candidate commit.

## Review identity and evidence

The reviewer must complete these fields before issuing a conclusion:

- Reviewer name and organization:
- Relevant security qualifications and experience:
- Independence/conflict-of-interest statement:
- Exact repository:
- Exact commit SHA reviewed:
- Pull request:
- Review date and environment:
- Files and commits actually examined:
- Tests independently rerun:
- External systems/configuration examined:

The review is invalid for release sign-off if the exact commit SHA is omitted or the reviewer only reads this summary.

## Required review scope

### Identity and account lifecycle

- Registration normalization, uniqueness, duplicate-account races, and enumeration resistance.
- Email verification token entropy, hashing, expiry, single use, replay prevention, delivery failure, and verified-email policy.
- Disabled-account behavior for existing access sessions and refresh credentials.
- Account lifecycle transitions and credential invalidation.

### Password and recovery security

- Scrypt parameters, salt generation, hash validation, timing-safe comparison, and dummy verification for unknown accounts.
- Password reset token hashing, expiry, single use, account eligibility, and invalidation of all outstanding challenges.
- Authenticated password change step-up verification, MFA enforcement, session/refresh revocation, and reset-token invalidation.
- Failure behavior when any store is unavailable between revocation and credential update.

### Sessions, cookies, and refresh tokens

- Access-session token entropy, hashed persistence, 15-minute maximum lifetime, device metadata, and revocation.
- Refresh-token entropy, hash persistence, 30-day family expiry, rotation, replay detection, family revocation, and stable device binding.
- HTTP-only, Secure-in-production, SameSite, path, expiry, and cookie-clearing behavior.
- CSRF/origin enforcement for state-changing routes.
- Separate-process races and compensation behavior across independent stores.
- Logout behavior when the access cookie is absent but a refresh cookie remains.

### MFA

- TOTP implementation and replay-counter handling.
- AES-256-GCM encryption, key validation, key lifecycle, and secret exposure.
- Enrollment single-winner behavior, recovery-code entropy/hashing/one-time use, and disablement revocation ordering.
- Password reauthentication for MFA management and login enforcement.

### Rate limiting and network trust

- Atomic SQLite and PostgreSQL fixed-window updates, expiry, pruning, and fail-closed storage errors.
- Production PostgreSQL pool creation, startup checks, shutdown, and multi-instance behavior.
- Trusted proxy CIDR configuration, right-to-left forwarded-chain resolution, malformed header fallback, and spoofing resistance.
- Per-IP rate-limit limitations, distributed password spraying, NAT concentration, and IPv6 address rotation.

### Audit and operations

- Audit allowlist, secret exclusion, sequence monotonicity, hash-chain integrity, migration, and concurrent append behavior.
- External anchor create-only semantics, read-after-write verification, rollback/truncation detection, and operational alerting.
- Logging and error responses for secret leakage.
- Health/readiness semantics and behavior during provider outage or unanchored tail growth.
- Dependency/supply-chain review and deployment secret handling.

### Migration and recovery

- Legacy user/session/refresh schema upgrades and data preservation.
- Versioned fixtures for all authentication stores.
- Multi-database backup consistency, restore order, and recovery behavior.
- Recovery on a replacement host and verification that old credentials cannot be revived.
- Explicitly distinguish tested SQLite behavior from untested multi-host PostgreSQL behavior.

## Existing automated evidence to independently verify

The Phase 2 branch includes unit, API, integration, concurrency, failure-injection, and PostgreSQL 16 CI tests. The reviewer must fetch the exact final commit and rerun the full configured suite. Prior successful runs on earlier commits are not evidence for a later commit.

The current CI workflow is `.github/workflows/database-tests.yml`; the full test entry point is `npm test`. The workflow provisions PostgreSQL 16 and enables the PostgreSQL rate-limiter integration suite.

## Required finding format

For every finding, record:

- Finding ID and title:
- Severity: Critical / High / Medium / Low / Informational:
- Affected exact file, function, and commit:
- Preconditions and threat scenario:
- Reproduction steps or test:
- Security impact:
- Evidence:
- Recommended remediation:
- Retest result and commit:

Do not omit unresolved findings. Any Critical or High finding blocks approval. Medium findings require a documented risk decision by the project owner; the reviewer must not silently waive them.

## Required conclusion

Select exactly one:

- APPROVED for the reviewed commit and explicitly stated scope.
- APPROVED WITH DOCUMENTED CONDITIONS (list every condition and owner).
- NOT APPROVED (list blocking findings).
- INSUFFICIENT EVIDENCE (list missing evidence).

The reviewer must state what was not tested. A positive result must never be generalized to a different commit, an untested deployment, or a production configuration that was not examined.

## Sign-off

- Exact commit SHA:
- Conclusion:
- Critical findings:
- High findings:
- Medium findings:
- Low findings:
- Conditions and owners:
- Reviewer signature/identity:
- Date:

**Until a qualified independent reviewer completes and signs this package for the exact final commit, Phase 2 independent security review remains pending.**
