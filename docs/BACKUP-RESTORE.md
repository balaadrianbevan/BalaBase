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

**Known release blockers:** database backups are separate operations, not one atomic cross-database snapshot. The file-content snapshot is tied to its verified file-metadata database backup and fails closed if referenced files are missing, changed, duplicated, or accompanied by unexpected snapshot entries. The file snapshot service can verify and restore the content into a new isolated directory without overwriting an existing path. Optional migration history, execution-coordinator, and configured destination-shard databases are included when migration services are enabled. Render Free has an ephemeral filesystem, so these local backup files are not durable across instance replacement. Do not treat this integration as production disaster recovery.

## Restore procedure

Perform restore drills in an isolated environment first.

1. Identify the required recovery point and preserve the original source databases.
2. Select a backup whose manifest and integrity checks are valid.
3. Verify SQLite integrity, required schema objects, and foreign-key consistency using the repository's backup verification components.
4. Restore to an isolated target path; do not overwrite the live source as part of a test.
5. Run the restore authorization and recovery workflow. Do not bypass trusted-principal, project/resource scope, replay, revocation, audit, or operation-lock checks.
6. Reconcile restore journals and recovery state.
7. Restore the matching file-content snapshot into a new, empty isolated storage directory using `DatabaseFileStorageBackupService.restoreSnapshot`; never point it at the live storage directory.
8. Start the application against the isolated restored database and file directory and verify health, authentication, project access, database reads/writes, and file metadata/content consistency.
9. Record the database backup identity, file snapshot ID, verification results, restore results, duration, operator, and any recovery gaps.

## Recovery safety

- Never delete the original source database as an automatic consequence of a restore.
- Never assume that copying a database file is equivalent to a verified restore.
- Fail closed if authorization, audit persistence, integrity verification, or recovery state cannot be checked.
- Preserve incident evidence until the recovery decision is complete.
- Do not test destructive restore procedures against production data.

## Drill evidence

A production recovery drill is an environment-specific activity. Record the recovery point objective (RPO), recovery time objective (RTO), measured results, integrity evidence, and follow-up actions. Repository CI tests the restore components but cannot certify the durability of a real deployment's disks, volumes, backups, or operational process.


## File-content restore component

The file-content restore helper is deliberately a staging operation. It verifies the snapshot and its paired metadata database before creating a new target directory. It refuses existing destinations and refuses destinations that overlap the source file-storage directory, backup directory, or snapshot directory. Each copied file is checked again for its recorded size and SHA-256 digest. A failed copy removes the incomplete target directory.

This helper does not atomically replace a running file-storage directory and does not by itself restore the paired SQLite database. Restore both into isolated paths, verify them together, and only then perform a separately approved deployment cutover. A CI pass is not a substitute for that real restore drill.


## Latest staging verification — 2026-12-27

The latest PR-head workflow [#972](https://github.com/balaadrianbevan/BalaBase/actions/runs/52125856472) passed the complete registered `npm test` chain and then contacted the live staging URL. The `/health` endpoint returned HTTP 200 with `status: operational`. This is a live health check, not a restore drill. Render Free's ephemeral filesystem cannot serve as durable backup storage, so the isolated database-and-file restore drill on persistent storage remains outstanding.


## Remote backup verification evidence

A configured remote provider is not proof of durable storage. The backup runtime reports provider configuration separately from upload acknowledgement and read-after-write verification. For a remote backup to be marked verified, BalaBase must retrieve the exact uploaded database object and independently match its SHA-256. A successful remote read-back still does not prove end-to-end recoverability: restore the paired file snapshot and database into isolated paths, validate their relationship and contents, and boot a restored service before recording a recovery drill as passed.


## Paired remote restore coordinator

The Tigris paired-recovery coordinator stages the file-metadata SQLite backup and its exact linked file snapshot as one controlled operation. It requires trusted authorization context supplied by the existing restore runtime, verifies the database backup and its required `stored_files` table, and requires the remote file manifest to match the same backup object key and SHA-256. Destinations must be separate, new paths. A failed file restore removes the staged outputs created by that operation. The coordinator never performs deployment cutover; the returned result explicitly reports `cutoverPerformed: false`. A separate operator decision and application-level validation are still required.

## Platform-wide recovery authorization status

A separate platform-operator authorization component now exists for future global recovery. It deliberately does not reuse project-owner authority. It accepts only a genuine trusted session identity on an explicit server-side allowlist and requires an exact global-restore action, explicit confirmation, and operator reference. The operator provider adapter now connects the platform allowlist decision to the persistent single-use authorization lifecycle in automated tests. It is not yet connected to the native server or an all-database recovery coordinator. Therefore no platform-wide restore endpoint is enabled, and the existing paired Tigris restore remains limited to its project-scoped file-metadata database and linked file snapshot. Do not configure or advertise global restore as operational until the full path is integrated, audited, tested against every registered backup target, and validated in an isolated persistent-storage drill.


## Platform-wide staged recovery

The dedicated platform operator route accepts one backup descriptor for every database target registered by the server. The coordinator rejects missing, duplicate, unknown, or target-mismatched object keys; restores each database with its required schema checks; verifies SQLite integrity and foreign keys; then restores the file snapshot paired to the exact file-metadata database key and digest. All outputs are staged in a private server-generated workspace. The response reports the workspace identifier and verification summary; it never changes live database paths or performs cutover. Operators must validate the staged application and separately approve any deployment cutover. The endpoint is disabled by default and must not be enabled against ephemeral storage.
