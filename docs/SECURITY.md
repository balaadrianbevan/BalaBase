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

## Platform-level recovery authorization boundary

Global database recovery is distinct from project-scoped database restoration. A project owner, editor, or viewer does not become a platform operator by virtue of project membership.

The `PlatformOperatorAuthorization` component accepts only genuine, unexpired BalaBase security contexts and checks the authenticated user ID against an explicit server-configured operator allowlist. It requires the exact `platform.database.restore` operation, an explicit `RESTORE_ALL_DATABASES` confirmation value, and an operator reference. Authorization decisions are short-lived and bound to the same operator and reference.

The allowlist parser accepts `BALABASE_PLATFORM_OPERATOR_IDS` as a comma-separated list of user IDs. A provider adapter now maps this boundary into the persistent single-use authorization lifecycle, with integration tests for explicit null project scope, confirmation, replay claim, audit, and project-owner denial. This setting is still not wired into the native HTTP server or an all-database restore endpoint. The adapter is a tested authorization building block, not evidence that global restore is enabled. The existing project-scoped remote restore route remains project-scoped. Before enabling global recovery, the platform allowlist must be provisioned through a controlled deployment process, authorization must be integrated with persistent single-use/replay controls and audit, and the complete recovery workflow must be tested. Never put operator IDs or secrets in client-controlled request fields.


## Native platform-wide restore endpoint

The dedicated `POST /api/platform/database/restore` route is wired separately from project-scoped restore. It derives the operator identity from the authenticated BalaBase session, requires the configured `BALABASE_PLATFORM_OPERATOR_IDS` allowlist, exact `RESTORE_ALL_DATABASES` confirmation, an operator reference, and a null project scope. Authorization is persisted, verified, replay-claimed, and audited before remote restore begins. The endpoint is disabled unless `BALABASE_PLATFORM_RESTORE_ENABLED=true`; production additionally requires an explicitly persistent authorization database path and persistence acknowledgement. This gate must remain off on ephemeral filesystems.


## Reported human technical review — 2026-12-28

The project owner reports that the owner's brother, described as a certified student of Livingstone International University with a degree in ICT/software engineering, reviewed the BalaBase security record and assessed the security as very good. This is recorded as a positive human technical review of that security record.

The record does not establish that every source file, deployed environment, infrastructure boundary, dependency, or restore workflow was independently tested. The exact reviewed commit, review date, methods, detailed scope, and itemized findings/severity register are not yet documented here. Do not represent this assessment as a comprehensive independent application-and-infrastructure security audit or as proof that no vulnerabilities exist. Preserve the reviewer's assessment accurately and complete the missing review metadata before treating the independent-review release gate as satisfied.
