# BalaBase Tigris Backup Storage

BalaBase uses SQLite as its database engine and Tigris as an optional S3-compatible remote backup destination.

## Render environment variables

Configure these privately in the BalaBase staging service. Never paste credentials into chat or commit them to GitHub.

- \`BALABASE_BACKUP_STORAGE_PROVIDER=tigris\`
- \`BALABASE_TIGRIS_ENDPOINT=https://t3.storage.dev\`
- \`BALABASE_TIGRIS_REGION=auto\`
- \`BALABASE_TIGRIS_BUCKET=balabase-phase1-backups\`
- \`BALABASE_TIGRIS_ACCESS_KEY_ID=[private access key ID]\`
- \`BALABASE_TIGRIS_SECRET_ACCESS_KEY=[private secret access key]\`

Use a bucket-scoped read-write key only. Do not grant account-wide administration.

## Object layout

- \`database/<target-id>/<backup-filename>\` — SQLite database backups.
- \`file-snapshots/<snapshot-id>/<stored-file-name>\` — uploaded file contents.
- \`file-snapshots/<snapshot-id>/snapshot-manifest.json\` — file metadata, paired database identity and checksums.

## Remote listing and retention

The adapter supports bounded ListObjectsV2 pagination. Remote retention is a two-step process: \`plan()\` lists candidates and protects the newest configured database backups or complete file-snapshot groups; \`apply(plan)\` is a dry run. Actual deletion requires \`{ confirm: true }\` and rechecks current remote state before deleting. File snapshot retention deletes all objects in an expired snapshot group together, never individual files from a retained snapshot.

## Remote database restore

Use \`TigrisRemoteRestoreService.restoreDatabase()\` with the exact object key and a trusted SHA-256 from the verified backup record. It downloads to a temporary file, checks SHA-256, SQLite integrity, foreign keys and required tables, then publishes the file into a new isolated destination without overwriting an existing file.

## Remote file snapshot restore

Use \`restoreFileSnapshot()\` with the snapshot ID, paired remote database backup key and the expected SHA-256 recorded for that database backup. The service verifies the remote manifest is paired with that exact database backup, downloads each file, verifies size and SHA-256, and writes files into a new isolated directory. Restore the paired metadata database separately and validate both restored datasets together before any cutover.

Each database target is backed up independently; these are not atomic cross-database snapshots. Never restore directly over a live database or live file-storage directory.

## Release verification

Run `npm run test:tigris-object-storage` and `npm run test:tigris-remote-recovery` (both are included in `npm test`). Automated tests use synthetic SQLite files and mock object storage; they do not prove a live Tigris connection. Before enabling the provider in staging, run CI. Then perform a real upload, retrieve exact database and file-snapshot objects, compare their hashes, restore both into fresh isolated paths, validate the service against the restored datasets, and record measured recovery time. Provider configuration or a successful upload alone is not proof of recoverability.
