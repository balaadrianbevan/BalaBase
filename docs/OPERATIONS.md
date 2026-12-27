# BalaBase Operations Runbook

## Routine checks

1. Monitor the service process and the `GET /health` endpoint.
2. Alert on non-200 health responses and repeated process restarts.
3. Monitor free disk space for database, backup, and file-content volumes.
4. Confirm backup jobs complete and backup verification succeeds.
5. Review authentication rate-limit events, authorization failures, storage quota rejections, and migration/recovery audit failures.
6. Keep the Node.js runtime and host operating system patched.

## Startup checks

- Confirm production environment variables are present.
- Confirm persistent directories exist and are writable by the service account.
- Confirm database and file-storage volumes are mounted.
- Confirm the allowed origin is exact and HTTPS is configured at the deployment edge.
- Keep migration services disabled unless the migration plan and recovery controls have been approved.

## Shutdown and restart

The HTTP server handles SIGTERM and SIGINT and attempts to close migration, authentication, database, file-storage, quota, and audit services. Use the platform's normal graceful termination period. Investigate shutdown errors before forcing termination.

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
4. Run smoke tests and a backup/restore validation.
5. Promote only after operational and security checks pass.
6. Keep a rollback plan that preserves database compatibility and backup evidence.

## Scope boundary

The current repository provides service-level checks and operational components. It does not include proof of a live multi-region deployment, 24/7 on-call coverage, external monitoring integration, or tested capacity at large scale. Those are deployment and operations responsibilities beyond repository CI.
