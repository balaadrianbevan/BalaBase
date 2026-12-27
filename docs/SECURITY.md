# BalaBase Security Baseline

## Security model

BalaBase treats authentication and authorization as server-side responsibilities. A request must not gain identity, ownership, or role privileges from client-supplied user IDs, project IDs, or role names. Protected operations must derive identity from a trusted session and apply project-scoped authorization.

## Implemented controls

The current codebase and automated suites cover:

- Authentication, session handling, logout, and password-reset flows.
- Project-scoped owner/editor/viewer authorization and deny-by-default checks.
- Origin validation for protected cookie operations.
- Authentication and file-storage rate limiting.
- File-storage quota enforcement, integrity checks, reconciliation, and verified backup-snapshot restoration that refuses existing or overlapping destinations.
- SQLite foreign-key enforcement and configured durability verification.
- Transaction serialization, rollback/failure containment, and connection lifecycle checks.
- Explicit authorization, request/resource binding, replay prevention, revocation, and persistent audit controls for restore workflows.
- Opt-in migration services, execution fencing, persistent migration history, and recovery audit evidence.

These are repository-level controls; they are not a substitute for an independent security assessment.

## Deployment requirements

1. Run a supported Node.js release (22.13.0 or newer).
2. Set `NODE_ENV=production` and configure `BALABASE_ALLOWED_ORIGIN` to the exact trusted browser origin.
3. Terminate HTTPS at a trusted reverse proxy or platform edge. Do not expose an unencrypted public HTTP listener.
4. Restrict filesystem access to the service account. Protect database files, WAL/SHM files if present, backup directories, and uploaded content.
5. Keep credentials and environment files out of source control and logs.
6. Keep shard migration disabled unless its configuration, authorization, destination capacity, audit persistence, and recovery procedure have been reviewed.
7. Apply OS updates and Node.js security updates, rotate credentials through the relevant deployment process, and review access logs.

## Known scope limits

- SQLite is the currently integrated database provider. The presence of shard-management and migration components does not certify distributed production operation or automatic traffic cutover.
- CI does not prove resistance to every attack, validate production secrets, or assess the security of the host, reverse proxy, network, or deployment platform.
- A production security review, dependency review, access-control review, and restore authorization review remain required before handling real user data at scale.

## Security incident response

If compromise is suspected, restrict access at the deployment edge, preserve relevant logs and database/backup evidence, rotate affected credentials, and restore only from a backup whose integrity and authorization have been independently checked. Record actions and decisions. Do not delete potential evidence during initial triage.


## Latest automated security evidence — 2026-12-27

CodeQL Security Analysis [run #28](https://github.com/balaadrianbevan/BalaBase/actions/runs/52126308261) passed for PR-head commit `32793da21d4feadedbba684fd39ed9426c6ab96f`. This is automated static analysis evidence only. The staging smoke check is being strengthened to verify that authentication, project, and file-storage endpoints reject requests without a session. These probes are not a substitute for an authenticated authorization review, independent security assessment, or restore authorization review.
