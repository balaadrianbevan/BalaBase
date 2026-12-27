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

The PR-head workflow [#973](https://github.com/balaadrianbevan/BalaBase/actions/runs/52126308263) successfully contacted `https://balabase-staging.onrender.com/health`; the endpoint returned HTTP 200 and `status: operational`. CodeQL [run #28](https://github.com/balaadrianbevan/BalaBase/actions/runs/52126308261) also passed. The current staging workflow checks service health only. The next smoke-check update adds read-only unauthenticated API-boundary probes for authentication, projects, and file storage. These probes must return HTTP 401 without sending cookies or creating records. They do not replace a successful authenticated user journey or a durable restore drill.
