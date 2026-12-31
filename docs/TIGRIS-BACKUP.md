# BalaBase Tigris Backup Storage

BalaBase uses SQLite as its database engine and Tigris as an optional S3-compatible remote backup destination. The Node.js adapter uses the maintained AWS SDK for JavaScript S3 client so request signing, endpoint addressing, retries, and S3 response parsing are handled by the SDK rather than a locally implemented Signature V4 signer.

## Render environment variables

Configure these privately in the BalaBase staging service. Never paste credentials into chat or commit them to GitHub.

- \`BALABASE_BACKUP_STORAGE_PROVIDER=tigris\`
- \`BALABASE_TIGRIS_ENDPOINT=https://t3.storage.dev\`
- \`BALABASE_TIGRIS_REGION=auto\`
- \`BALABASE_TIGRIS_BUCKET=balabase-phase1-backups\`
- \`BALABASE_TIGRIS_ACCESS_KEY_ID=[private access key ID]\`
- \`BALABASE_TIGRIS_SECRET_ACCESS_KEY=[private secret access key]\`
- \`BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED=false\` (default; enable only after reviewing retention policy and testing recovery)

Use a bucket-scoped read-write key only. Do not grant account-wide administration. The adapter uses the SDK's standard virtual-hosted bucket addressing with the global Tigris endpoint; keep the endpoint as `https://t3.storage.dev` and region as `auto`. Do not manually change the endpoint to a bucket-specific hostname or enable path-style addressing unless a separately tested compatibility requirement is documented.

## Object layout

- \`database/<target-id>/<backup-filename>\` — SQLite database backups.
- \`file-snapshots/<snapshot-id>/<stored-file-name>\` — uploaded file contents.
- \`file-snapshots/<snapshot-id>/snapshot-manifest.json\` — file metadata, paired database identity and checksums.

## Remote listing and retention

The adapter supports bounded ListObjectsV2 pagination. The runtime can execute remote retention after a successful backup when \`BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED=true\`; it is disabled by default. It applies \`BALABASE_BACKUP_KEEP_LAST\` and \`BALABASE_BACKUP_MAX_AGE_DAYS\` to the database target prefix and, for the file-metadata target, to complete file-snapshot groups. Manual \`plan()\` is non-destructive and \`apply(plan)\` remains a dry run unless \`{ confirm: true }\` is supplied. Before deleting each group, the manager refreshes the listing, recalculates protected groups, and compares every planned key, modification time, and size. Changed or incomplete groups are skipped. Listing and deletion are not an atomic compare-and-delete operation; pause concurrent writers during operator-run retention.

## Remote database restore

Use \`TigrisRemoteRestoreService.restoreDatabase()\` with the exact object key and a trusted SHA-256 from the verified backup record. It downloads to a temporary file, checks SHA-256, SQLite integrity, foreign keys and required tables, then publishes the file into a new isolated destination without overwriting an existing file.

## Remote file snapshot restore

Use \`restoreFileSnapshot()\` with the snapshot ID, paired remote database backup key and the expected SHA-256 recorded for that database backup. The service verifies the remote manifest is paired with that exact database backup, downloads each file, verifies size and SHA-256, and writes files into a new isolated directory. Restore the paired metadata database separately and validate both restored datasets together before any cutover.

Each database target is backed up independently; these are not atomic cross-database snapshots. Never restore directly over a live database or live file-storage directory.

## Release verification

Run `npm run test:tigris-object-storage` and `npm run test:tigris-remote-recovery` (both are included in `npm test`). The object-storage tests inject a fake S3 client and validate command inputs, response normalization, pagination, error classification, and credential-safe diagnostics without contacting Tigris. Automated tests use synthetic SQLite files and mock object storage; they do not prove a live Tigris connection. Before enabling the provider in staging, run CI. Then perform a real upload, retrieve exact database and file-snapshot objects, compare their hashes, restore both into fresh isolated paths, validate the service against the restored datasets, and record measured recovery time. Provider configuration or a successful upload alone is not proof of recoverability.


Upload-only S3-compatible providers remain supported while remote retention is disabled. List and delete capabilities are required only when `BALABASE_TIGRIS_REMOTE_RETENTION_ENABLED=true`.


## Backup verification status

The health/status fields distinguish configuration from verified remote durability. `persistentStorageConfigured` and `remoteStorageConfigured` mean only that an object-storage provider was configured. `remoteWriteVerified` means the provider acknowledged the upload and returned the expected SHA-256. `remoteReadVerified` means BalaBase retrieved the exact uploaded database object and independently recalculated its SHA-256. `remoteStorageVerified` is true only when both write and read-back verification succeeded for the latest backup. Upload-only providers can remain configured and usable, but they do not qualify as read-back verified. This status is not a substitute for restoring the database and linked file snapshot into isolated paths and validating the restored service.


## Paired remote recovery coordinator

`TigrisRemoteRecoveryCoordinator` composes the remote database and file restore helpers behind the existing trusted restore runtime. The request must identify a file-metadata database backup, its trusted SHA-256, and the matching snapshot ID. The coordinator requires the database to pass integrity verification with the `stored_files` table, then restores the linked file snapshot only when its manifest proves the same database key and hash. Both destinations must be new and non-overlapping. If file restoration fails after the database is staged, the coordinator removes the staged outputs it created. The result is isolated staging only: `cutoverPerformed` is always false. Invoke it through `RestoreRuntimeComposition` so trusted authorization consumption and runtime audit recording remain in the execution path. This component does not replace a production operator workflow or a real restore drill.


## Server-generated restore workspaces

The paired recovery coordinator requires `TigrisRemoteRecoveryWorkspaceManager`. It creates a unique private workspace below the configured restore-staging root and derives the database and file destinations itself. Restore requests accept only the snapshot ID, the paired file-metadata database object key, and its trusted SHA-256; client-supplied filesystem paths are rejected. If either restore fails, the coordinator removes the entire generated workspace. Successful restores remain isolated and return only a workspace ID, not filesystem paths. The workspace root must be a real directory and must not be a symbolic link. Configure its location as a server-owned path with suitable persistent capacity before enabling the operator workflow.


## Native remote-restore API registration

The remote restore route is registered in the native Node HTTP dispatcher before the general database API:

- `POST /api/database/projects/:projectId/restore`
- `BALABASE_REMOTE_RESTORE_ENABLED=true` is required to activate it.
- Activation requires the Tigris provider to be configured and its startup health checks to pass.
- Production activation additionally requires an explicit authorization database path and `BALABASE_RESTORE_AUTHORIZATION_STORAGE_PERSISTENT=true`. This setting is an operator assertion; it is not proof that a persistent disk is attached. Verify the hosting disk configuration independently before enabling it.
- The authorization database is separate from the application databases and contains the single-use authorization/revocation state and append-only audit chain.
- The endpoint uses the existing HttpOnly session cookie, trusted security context, project-owner restore permission, strict application-origin validation, bounded JSON body, and restore rate limit.
- If disabled or not ready, the restore route responds with HTTP 503 rather than falling through to the general database API.
- Shutdown closes the restore runtime before the other application stores.
- The endpoint currently restores only the paired file-metadata database and uploaded file snapshot into an isolated workspace. It does not restore every BalaBase database, and it never performs cutover.

Do not enable this endpoint on an ephemeral filesystem. Do not treat a configured provider as proof of remote upload/read-back or successful restore. Complete a real isolated restore drill and record integrity, RPO and RTO before operational use.


## CI remote-backup release gate

The staging workflow sets `BALABASE_REQUIRE_REMOTE_BACKUP_VERIFICATION=true`. After confirming the exact deployed commit and unauthenticated API boundaries, it polls `GET /health` until the latest remote backup set is fully verified or the bounded wait expires. The gate requires remote storage configuration, successful remote writes and exact-object read-back SHA-256 verification for every registered database target, the verified backup-set manifest, and the paired remote file snapshot. It also checks that the manifest records the sequential consistency mode and explicitly states that the cross-database backup is not atomic.

This gate proves that the live service uploaded and retrieved the current backup objects and verified their hashes. It does **not** prove that a restore succeeds. A separate isolated database-and-file restore drill on durable storage, followed by restored-service validation and measured RPO/RTO, remains mandatory.


## Manual real-Tigris isolated restore drill

The repository includes a manually dispatched GitHub Actions workflow at `.github/workflows/remote-tigris-restore-drill.yml`. It is restricted to the Phase 1 working branch and has read-only GitHub repository permissions. It uses a temporary GitHub-hosted runner directory, downloads the latest structurally valid seven-target backup-set manifest and paired file snapshot, and verifies all database and file objects through `TigrisRemoteRestoreService`. The runner removes its temporary restore workspace when the job finishes. A non-secret JSON report is retained as a short-lived workflow artifact.

The workflow requires two **new, dedicated** GitHub Actions secrets:

- `BALABASE_RESTORE_TIGRIS_ACCESS_KEY_ID`
- `BALABASE_RESTORE_TIGRIS_SECRET_ACCESS_KEY`

These must be newly issued credentials for this drill, not credentials previously used or shared elsewhere. Restrict the key to the `balabase-phase1-backups` bucket and list/get operations only if the provider supports that permission scope. If the provider cannot issue a bucket-scoped read-only key, do not substitute an existing read-write or account-wide key; pause and review the access-control options first. Never put credential values in source control, workflow inputs, logs, artifacts, or chat.

Run the workflow manually from the `fix/phase1-normalize-nested-module-paths` branch only after the two new secrets have been configured privately. The workflow has no push, pull-request, or scheduled trigger. It performs only object listing and object reads. It does not upload, overwrite, or delete remote objects; it does not call the staging API; and it does not activate the protected restore endpoint.

A successful run demonstrates that the selected real remote database backups and paired file snapshot can be downloaded and integrity-checked in an isolated temporary environment. The report records backup age and download/verification duration. These measurements are not a service RTO: the workflow does not start the restored BalaBase application or test a durable hosting disk. The seven database copies remain sequential rather than an atomic cross-database snapshot. The final Phase 1 durable-storage restore drill, restored-service validation, and independent security review are still required.
