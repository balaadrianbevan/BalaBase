# BalaBase Operations Runbook

## Routine checks

1. Monitor the service process and the `GET /health` endpoint.
2. Alert on non-200 health responses and repeated process restarts.
3. Monitor free disk space for database, backup, and file-content volumes.
4. Confirm backup jobs complete and backup verification succeeds.
5. Review authentication rate-limit events, authorization failures, storage quota rejections, and migration/recovery audit failures.
6. Keep the Node.js runtime and host operating system patched.

## Backup scheduler

The backend runs a coordinated sequential backup cycle across every registered SQLite store: core records, users, sessions, projects, file metadata, file quotas, migration recovery audit, and optional migration/shard targets. After every database backup is independently verified, the suite verifies the remote file snapshot and publishes a remote backup-set manifest with read-after-write SHA-256 verification. The manifest records every target object key/hash and the file snapshot paired to the file-metadata database backup. The set is sequential, not an atomic cross-database snapshot; its start/end window is recorded. Configure `BALABASE_BACKUP_DIRECTORY`, `BALABASE_BACKUP_INTERVAL_MS`, `BALABASE_BACKUP_KEEP_LAST`, `BALABASE_BACKUP_MAX_AGE_DAYS`, `BALABASE_BACKUP_RATE`, and `BALABASE_BACKUP_ENABLED` as needed. The `/health` response reports aggregate scheduler state under `backups`, including whether the latest complete remote backup set is verified. A local backup directory on Render Free is ephemeral and must not be treated as durable backup storage.

## Startup checks

- Confirm production environment variables are present.
- Confirm persistent directories exist and are writable by the service account.
- Confirm database and file-storage volumes are mounted.
- Confirm the allowed origin is exact and HTTPS is configured at the deployment edge.
- Keep migration services disabled unless the migration plan and recovery controls have been approved.

## Shutdown and restart

The HTTP server handles SIGTERM and SIGINT and waits for the database backup suite and any active file-content snapshot to finish before closing migration, authentication, database, file-storage, quota, and audit services. Use the platform's normal graceful termination period. Investigate shutdown errors before forcing termination.

## Degraded service

If health checks fail:

1. Stop routing new traffic if the service is not safe to use.
2. Preserve logs and database/backup files.
3. Identify which dependency failed using the health response and service logs.
4. Do not delete or overwrite source databases during diagnosis.
5. Restore only through the verified restore and authorization workflow.
6. Record the incident, decisions, and validation performed before reopening traffic.

## Release procedure

1. Review the release commit and changes.
2. Require the complete GitHub Actions database workflow and CodeQL to pass on the same commit.
3. Confirm the Render service is configured to deploy the intended feature branch and wait for the exact commit identity to appear in `GET /health`.
4. Run the live unauthenticated API-boundary smoke checks; require HTTP 401 for protected routes without cookies.
5. Require the staging smoke check to confirm remote database write/read-back verification, the complete backup-set manifest, and the paired file snapshot.
6. Run an authenticated disposable-account journey in a controlled staging environment.
7. Complete a paired database-and-file restore drill on durable persistent storage before production use.
8. Promote only after operational and independent security checks pass.
9. Keep a rollback plan that preserves database compatibility and backup evidence.

## Deployment identity

For Git-backed Render services, the platform supplies `RENDER_GIT_COMMIT` at runtime. BalaBase exposes only a validated 40-character commit SHA at `GET /health` as `deployment.commitSha`. The smoke check compares it to `BALABASE_EXPECTED_COMMIT` and fails if the field is missing, malformed, or different.

Render may continue serving the previous healthy instance while a new revision builds and deploys. The smoke checker therefore waits up to the configured bounded retry window (`BALABASE_DEPLOYMENT_WAIT_ATTEMPTS`, default 60; `BALABASE_DEPLOYMENT_WAIT_INTERVAL_MS`, default 10000 ms). It never treats an old healthy deployment as the expected new revision. If the wait expires, inspect the Render Deploys page for the linked branch, latest deploy state, and build/start logs; do not bypass the SHA check.

## Scope boundary

The current repository provides service-level checks and operational components. It does not include proof of a live multi-region deployment, 24/7 on-call coverage, external monitoring integration, or tested capacity at large scale. Those are deployment and operations responsibilities beyond repository CI.

## Latest candidate evidence — 2026-12-27

- Candidate: `17d83daa010ed51ad3abca4a9b192e733538338f`.
- [Database Tests #975](https://github.com/balaadrianbevan/BalaBase/actions/runs/52133317184): `npm test` passed, but the combined workflow failed at the live commit-identity check because staging did not yet return a valid deployed SHA.
- [CodeQL #30](https://github.com/balaadrianbevan/BalaBase/actions/runs/52133317196): passed.
- The next update adds bounded deployment polling. A passing health response from an older revision is not sufficient release evidence.


## Remote restore endpoint

The native HTTP server reserves `POST /api/database/projects/:projectId/restore` for the guarded Tigris restore runtime. The route is disabled by default and fails closed with HTTP 503 when disabled or not ready. It must only be enabled after Tigris credentials are configured privately and the separate restore-authorization SQLite database is placed on verified persistent storage. In production, configure `BALABASE_RESTORE_AUTHORIZATION_DATABASE_PATH` and set `BALABASE_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT=true` only after confirming the host's persistent disk mount. The latter is an operator declaration, not an automatic storage durability test.

The endpoint uses trusted sessions, project-owner `database:restore` permission, origin validation, request-size limits, single-use authorization, append-only audit, and per-project/socket rate limiting. Its current recovery scope is limited to the file-metadata database and paired file snapshot; it does not constitute a full all-database recovery or an approved cutover.


## Platform-wide restore

The dedicated platform operator workflow is disabled by default. To enable it, configure `BALABASE_PLATFORM_RESTORE_ENABLED=true`, an explicit comma-separated `BALABASE_PLATFORM_OPERATOR_IDS` allowlist, remote object storage, and a dedicated authorization database. In production also configure `BALABASE_PLATFORM_RESTORE_AUTHORIZATION_DATABASE_PATH` and set `BALABASE_PLATFORM_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT=true` only after verifying the mounted persistent volume. Use `GET /api/platform/database/backup-sets/latest` with an authenticated allowlisted operator session to retrieve the latest verified backup-set ID and SHA-256. Submit those values to `POST /api/platform/database/restore` with the exact `RESTORE_ALL_DATABASES` confirmation and an operator reference. The handler records authorization and execution audit events, stages every database plus paired files in a private generated workspace, and never performs live cutover. The operator must inspect the staged workspace and separately approve any deployment cutover. Do not enable this feature on Render Free or another ephemeral filesystem.


## Remote backup smoke verification

The staging workflow uses `npm run smoke:staging` with `BALABASE_REQUIRE_REMOTE_BACKUP_VERIFICATION=true`. The smoke check waits for a verified backup set and fails if Tigris is merely configured but database write/read-back verification, the complete backup-set manifest, or the paired file snapshot is missing. The default remote-backup wait is bounded to 60 attempts at 10 seconds each; the workflow can override these values with `BALABASE_REMOTE_BACKUP_WAIT_ATTEMPTS` and `BALABASE_REMOTE_BACKUP_WAIT_INTERVAL_MS`.

A passing remote-backup smoke check is not a restore drill and does not establish persistent recovery capacity, atomic cross-database consistency, or a measured RPO/RTO.
