# Phase 1 threat model

This is an engineering threat-model draft, not an independent security conclusion.

## Assets

- User credentials and password hashes.
- Session-token hashes and active session state.
- Project records, ownership, and membership roles.
- Core collections and records.
- File metadata, file content, quota state, and backup objects.
- Migration and recovery audit records.
- Deployment secrets, database credentials, and object-storage credentials.

## Trust boundaries

1. Internet client to HTTP API.
2. Cookie/session validation to trusted user identity.
3. Authenticated user to project-level authorization.
4. API process to PostgreSQL/SQLite storage.
5. API process to remote object storage.
6. Backup/restore worker to remote backup objects and restored database.
7. CI candidate to staging deployment and test credentials.

## Threat scenarios requiring reviewer verification

- Forged or replayed session tokens; token leakage; expired or revoked sessions.
- Client-supplied user IDs or roles bypassing trusted identity.
- Cross-project access through missing or inconsistent membership checks.
- SQL injection or unsafe schema/table identifiers.
- Concurrent upload reservations causing quota undercount or overrun.
- File metadata/content divergence after partial upload or deletion.
- Backup sets mixing database generations or omitting required data.
- Stale or manipulated recovery watermarks.
- Restore of untrusted or corrupt backup objects.
- Secret disclosure in logs, API responses, CI artifacts, or error messages.
- Origin/CSRF weaknesses and insecure cookie configuration.
- Denial of service through unbounded payloads, expensive operations, or resource exhaustion.
- Unsafe migration cutover, source deletion, or partial rollback.

## Required analysis

For each scenario, identify the control, its code location, tests, operational dependency, bypass paths, and residual risk. Do not infer a control from documentation alone.