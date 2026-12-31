# File-content backup and recovery

The file-metadata SQLite backup is the authority for each file-content snapshot. The backup service opens that verified metadata snapshot, enumerates its `stored_files` rows, and copies only the UUID-named payloads referenced by that snapshot. A missing file, size mismatch, unexpected directory entry, symlink, or checksum mismatch fails the snapshot.

For remote storage, each payload and the snapshot manifest are uploaded under `file-snapshots/{snapshotId}/` with conditional creation. The manifest publishes both `remoteDatabaseBackupKey` and the exact `uploadedFiles` list consumed by the platform backup-set verifier and isolated Tigris restore service. The service reads every uploaded object back and checks its size and SHA-256 before publishing the snapshot as verified. Remote health checks verify the manifest and object checksums. Retention removes local and remote file snapshots only when their paired metadata backup is no longer retained.

## Recovery sequence

1. Restore the paired `file-metadata` SQLite backup into the isolated recovery backup directory.
2. Verify its SHA-256 and SQLite integrity.
3. Call `restoreRemoteSnapshot` with the matching snapshot ID, restored metadata backup path, and a new empty destination storage directory.
4. Verify the returned file count and checksums before starting the restored application.
5. Keep the restored database and file directory isolated until the application-level recovery checks pass.

This does not make the multi-database backup set an atomic cross-database transaction. The file snapshot is tied to the exact file-metadata SQLite backup, which prevents payloads from being paired with a different metadata generation. PostgreSQL-backed file payloads and metadata are not included by this SQLite file-storage integration.
