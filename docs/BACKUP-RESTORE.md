# BalaBase Backup and Restore Runbook

## Scope

The current implementation provides SQLite online backup creation, backup integrity verification, manifests, retention policy components, restore validation, recovery assessment, operation journals/locks, and authorization/audit controls. A verified backup is necessary but is not, by itself, proof that an application has been successfully restored.

## Current automated backup integration

The backend now starts a scheduled, integrity-verified backup runtime for the core BalaBase records database. It creates an initial backup at startup and repeats according to `BALABASE_BACKUP_INTERVAL_MS` (default: 24 hours). The backup manifest is stored in the configured backup directory, retention uses `BALABASE_BACKUP_KEEP_LAST` and `BALABASE_BACKUP_MAX_AGE_DAYS`, and shutdown waits for an active backup to finish.

Configuration:

- `BALABASE_BACKUP_ENABLED`: `true` or `false` (default `true`).
- `BALABASE_BACKUP_DIRECTORY`: backup directory (default `./data/backups`).
- `BALABASE_BACKUP_INTERVAL_MS`: interval in milliseconds (minimum 1000; default 86400000).
- `BALABASE_BACKUP_KEEP_LAST`: number of recent backups to retain (default 10).
- `BALABASE_BACKUP_MAX_AGE_DAYS`: maximum backup age (default 30).
- `BALABASE_BACKUP_RATE`: SQLite backup transfer rate (default 100).

The `/health` response reports this as `backups.coreDatabase`. Its scope is explicitly `core_database_only`; it is not a complete service backup.

## Backup requirements

- Back up each persistent SQLite database used by the service, not only the main records database.
- Coordinate the database snapshots with the file-content directory so metadata does not refer to missing file content and file content is not orphaned.
- Store backups outside the live data directory, on protected persistent storage.
- Restrict backup read/write permissions to the service/operator accounts.
- Retain multiple known-good restore points and monitor storage capacity.
- Preserve backup manifests and integrity evidence with the backup artifacts.

The database backup service uses SQLite's online backup API, verifies the generated snapshot, and publishes it only after successful verification. The service rejects an existing destination and avoids replacing it.

**Known release blocker:** the automated runtime currently backs up only the core records database. User, session, project, file-metadata, file-quota, migration-audit databases and uploaded file contents still require coordinated backup coverage. Render Free also has an ephemeral filesystem, so these local backup files are not durable across instance replacement. Do not treat this integration as production disaster recovery.

## Restore procedure

Perform restore drills in an isolated environment first.

1. Identify the required recovery point and preserve the original source databases.
2. Select a backup whose manifest and integrity checks are valid.
3. Verify SQLite integrity, required schema objects, and foreign-key consistency using the repository's backup verification components.
4. Restore to an isolated target path; do not overwrite the live source as part of a test.
5. Run the restore authorization and recovery workflow. Do not bypass trusted-principal, project/resource scope, replay, revocation, audit, or operation-lock checks.
6. Reconcile restore journals and recovery state.
7. Start the application against the isolated restored data and verify health, authentication, project access, database reads/writes, and file metadata/content consistency.
8. Record the backup identity, verification result, restore result, duration, operator, and any recovery gaps.

## Recovery safety

- Never delete the original source database as an automatic consequence of a restore.
- Never assume that copying a database file is equivalent to a verified restore.
- Fail closed if authorization, audit persistence, integrity verification, or recovery state cannot be checked.
- Preserve incident evidence until the recovery decision is complete.
- Do not test destructive restore procedures against production data.

## Drill evidence

A production recovery drill is an environment-specific activity. Record the recovery point objective (RPO), recovery time objective (RTO), measured results, integrity evidence, and follow-up actions. Repository CI tests the restore components but cannot certify the durability of a real deployment's disks, volumes, backups, or operational process.
