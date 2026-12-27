# BalaBase Operations Runbook

## Routine checks

1. Monitor the service process and the `GET /health` endpoint.
2. Alert on non-200 health responses and repeated process restarts.
3. Monitor free disk space for database, backup, and file-content volumes.
4. Confirm backup jobs complete and backup verification succeeds.
5. Review authentication rate-limit events, authorization failures, storage quota rejections, and migration/recovery audit failures.
6. Keep the Node.js runtime and host operating system patched.

## Backup scheduler

The backend schedules verified backups of seven baseline SQLite stores: core records, users, sessions, projects, file metadata, file quotas, and migration recovery audit. If migration services are enabled, migration history, execution-coordinator, and destination-shard stores are registered as additional backup targets. Configure `BALABASE_BACKUP_DIRECTORY`, `BALABASE_BACKUP_INTERVAL_MS`, `BALABASE_BACKUP_KEEP_LAST`, `BALABASE_BACKUP_MAX_AGE_DAYS`, `BALABASE_BACKUP_RATE`, and `BALABASE_BACKUP_ENABLED` as needed. The `/health` response reports aggregate scheduler state under `backups`, with individual store state under `backups.targets`. Backups are separate per database and are not a single atomic cross-database snapshot. The file-metadata backup triggers a verified content snapshot linked by snapshot ID and database-backup hash. The snapshot can be restored only to a new isolated directory; it will not overwrite the live storage directory or an existing destination. A local backup directory on Render Free is ephemeral and must not be treated as durable backup storage.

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
2. Require the complete GitHub Actions workflow to pass on that commit.
3. Deploy to a non-production environment first.
4. Run smoke tests and a backup/restore validation, including the paired file-content snapshot restored to an isolated new directory.
5. Promote only after operational and security checks pass.
6. Keep a rollback plan that preserves database compatibility and backup evidence.

## Scope boundary

The current repository provides service-level checks and operational components. It does not include proof of a live multi-region deployment, 24/7 on-call coverage, external monitoring integration, or tested capacity at large scale. Those are deployment and operations responsibilities beyond repository CI.


## Latest staging evidence — 2026-12-27

The PR-head workflow [#974](https://github.com/balaadrianbevan/BalaBase/actions/runs/52128225695) passed the complete database test workflow on baseline commit `61d544d5be09e452ee2e1e0b48340d5fa6d6f946`. Its live staging checks confirmed HTTP 200 with `status: operational` and verified that the authentication, projects, and file-storage endpoints reject unauthenticated requests with HTTP 401. CodeQL [run #29](https://github.com/balaadrianbevan/BalaBase/actions/runs/52128225685) also passed on that baseline commit. At that point the health response did not yet expose the deployed commit SHA, so exact deployment identity was not proven. The deployment-identity update described above is pending its own CI and live run. These checks do not replace an authenticated user journey or a durable restore drill.


## Deployment identity verification

For Render Git-backed deployments, the backend reads the platform-provided `RENDER_GIT_COMMIT` value and exposes only a validated 40-character commit SHA at `GET /health` as `deployment.commitSha`. If the runtime value is absent or malformed, the health response reports a null commit identity; it does not expose other environment variables.

The GitHub Actions live smoke check must set:

- `BALABASE_SMOKE_BASE_URL` to the HTTPS staging origin.
- `BALABASE_EXPECTED_COMMIT` to the exact source revision expected to be deployed. For pull requests, use `github.event.pull_request.head.sha`; for push runs, use `github.sha`.

Run `npm run deployment:smoke` with both variables set. The check fails if the expected SHA is missing or malformed, the health response omits a valid deployed SHA, or the deployed SHA differs from the expected SHA. A successful match proves deployment identity for that check; it does not prove authenticated user workflows, persistent storage, disaster recovery, or production capacity. Do not publish secrets in health responses.
