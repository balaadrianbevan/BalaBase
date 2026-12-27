# BalaBase Tigris Backup Storage

BalaBase uses SQLite as its database engine and Tigris as an optional S3-compatible remote backup destination.

## Render environment variables

Configure these privately in the BalaBase staging service. Never paste credentials into chat or commit them to GitHub.

- `BALABASE_BACKUP_STORAGE_PROVIDER=tigris`
- `BALABASE_TIGRIS_ENDPOINT=https://t3.storage.dev`
- `BALABASE_TIGRIS_REGION=auto`
- `BALABASE_TIGRIS_BUCKET=balabase-phase1-backups`
- `BALABASE_TIGRIS_ACCESS_KEY_ID=[private access key ID]`
- `BALABASE_TIGRIS_SECRET_ACCESS_KEY=[private secret access key]`

Use a bucket-scoped read-write key only. Do not grant account-wide administration.

## Object layout

- `database/<target-id>/<backup-filename>` — SQLite database backups.
- `file-snapshots/<snapshot-id>/<stored-file-name>` — uploaded file contents.
- `file-snapshots/<snapshot-id>/snapshot-manifest.json` — file metadata and checksums.

## Remote listing and retention

The S3-compatible adapter supports ListObjectsV2 pagination. Listings have bounded page and object limits. Remote retention is deliberately a two-step operation: `plan()` lists candidates and protects the newest configured objects; `apply(plan)` is a dry run. Actual deletion requires an explicit `{ confirm: true }`. Only the supported database-target and file-snapshot prefixes are accepted. Review plans before deletion. Soft-delete behavior is governed by the Tigris bucket configuration.

## Remote database restore

Use `TigrisRemoteRestoreService.restoreDatabase()` with the exact object key and a trusted SHA-256 value obtained from the verified backup record. It downloads to a temporary file, checks the hash, runs SQLite integrity, foreign-key and required-table checks, then publishes the result to a new destination using exclusive creation. The destination parent must already exist and must not be a symbolic link. Never restore over a live database.

Example:

```js
const result = await restoreService.restoreDatabase({
  key: "database/core/balabase-example.sqlite",
  expectedSha256: verifiedBackup.sha256,
  destinationPath: "/isolated-restore/core.sqlite",
  requiredTables: ["database_collections", "database_records"]
});
```

Each registered database target is backed up independently; this is not an atomic cross-database snapshot. File snapshots must be retrieved and verified separately and paired with the corresponding file-metadata database backup before any cutover.

## Release verification

Automated tests use synthetic SQLite files and mock object storage. They do not prove a live Tigris connection. Before enabling this provider in staging, run CI. Then perform a real upload, retrieve the exact object, compare its SHA-256, restore into a fresh isolated directory, run the full service-level validation, and record measured recovery time. Do not treat provider configuration or an HTTP upload alone as proof of recoverability.
