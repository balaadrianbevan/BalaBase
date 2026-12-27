# BalaBase Backup and Restore Runbook

## Scope

The current implementation provides SQLite online backup creation, backup integrity verification, manifests, retention policy components, restore validation, recovery assessment, operation journals/locks, and authorization/audit controls. A verified backup is necessary but is not, by itself, proof that an application has been successfully restored.

## Current automated backup integration

The backend now starts independent scheduled, integrity-verified SQLite backups for seven baseline stores: core records, users, sessions, projects, file metadata, file quotas, and migration recovery audit. When shard migration is enabled, migration history, migration execution coordination, and each configured destination shard are added to the backup target registry. Each store receives its own backup subdirectory and manifest. Initial backups begin at startup; scheduled backups repeat according to `BALABASE_BACKUP_INTERVAL_MS` (default: 24 hours). Retention uses `BALABASE_BACKUP_KEEP_LAST` and `BALABASE_BACKUP_MAX_AGE_DAYS`. Shutdown waits for active backup work to finish.

Configuration:

- `BALABASE_BACKUP_ENABLED`: `true` or `false` (default `true`).
- `BALABASE_BACKUP_DIRECTORY`: backup directory (default `./data/backups`).
- `BALABASE_BACKUP_INTERVAL_MS`: interval in milliseconds (minimum 1000; default 86400000).
- `BALABASE_BACKUP_KEEP_LAST`: number of recent backups to retain (default 10).
- `BALABASE_BACKUP_MAX_AGE_DAYS`: maximum backup age (default 30).
- `BALABASE_BACKUP_RATE`: SQLite backup transfer rate (default 100).

The `/health` response reports the aggregate under `backups`, with each database's scheduler state under `backups.targets`. Its scope is `registered_sqlite_databases`. The file-metadata backup also triggers a linked content snapshot under `file-contents/<snapshot-id>`; the snapshot manifest records the matching verified file-metadata database backup hash.

## Backup requirements

- Back up each persistent SQLite database used by the service, not only the main records database.
- Coordinate the database snapshots with the file-content directory so metadata does not refer to missing file content and file content is not orphaned.
- Store backups outside the live data directory, on protected persistent storage.
- Restrict backup read/write permissions to the service/operator accounts.
- Retain multiple known-good restore points and monitor storage capacity.
- Preserve backup manifests and integrity evidence with the backup artifacts.

The database backup service uses SQLite's online backup API for each registered database, verifies each generated snapshot, and publishes it only after successful verification. Each database has a separate manifest and retention scope. The service rejects an existing destination and avoids replacing it.

**Known release blockers:** database backups are separate operations, not one atomic cross-database snapshot. The file-content snapshot is tied to its verified file-metadata database backup and fails closed if referenced files are missing or changed. Optional migration history, execution-coordinator, and configured destination-shard databases are included when migration services are enabled. Render Free has an ephemeral filesystem, so these local backup files are not durable across instance replacement. Do not treat this integration as production disaster recovery.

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
