# BalaBase Tigris Backup Storage

BalaBase keeps SQLite as its database engine. Tigris is an optional S3-compatible remote destination for verified database backups and uploaded-file snapshots.

## Render environment variables

Set these on the BalaBase staging service:

- `BALABASE_BACKUP_STORAGE_PROVIDER=tigris`
- `BALABASE_TIGRIS_ENDPOINT=https://t3.storage.dev`
- `BALABASE_TIGRIS_REGION=auto`
- `BALABASE_TIGRIS_BUCKET=balabase-phase1-backups`
- `BALABASE_TIGRIS_ACCESS_KEY_ID=[your access key ID]`
- `BALABASE_TIGRIS_SECRET_ACCESS_KEY=[your secret access key]`

Keep both key values private. Never commit them to GitHub or paste them into chat. Grant the key access only to the backup bucket, not account-wide administration.

## Remote object layout

- `database/<target-id>/<backup-filename>` — verified SQLite backup files.
- `file-snapshots/<snapshot-id>/<stored-file-name>` — uploaded file contents.
- `file-snapshots/<snapshot-id>/snapshot-manifest.json` — snapshot metadata and remote object checksums.

The service verifies the local database backup before upload and compares the uploaded byte count and SHA-256 digest with the verified local artifact. File snapshots are verified against the paired file-metadata backup before upload.

## Important limitations

This integration writes verified backup objects to Tigris. A complete remote-download and isolated restore workflow, remote retention/deletion policy, live Tigris round-trip test, and measured recovery drill are still required before remote backup durability can be accepted as a Phase 1 release gate.

Do not treat a configured provider or successful HTTP upload as proof that a full restore works. First use synthetic test data and verify the remote objects and hashes.
