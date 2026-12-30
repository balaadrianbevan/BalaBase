# Persistent storage configuration

BalaBase currently stores its primary SQLite databases and uploaded file content on
the local filesystem. A hosting provider's writable filesystem is not necessarily
durable across restarts, redeployments, or instance replacement.

## Declare a persistent data directory

When the hosting environment provides an attached persistent volume, configure:

- `BALABASE_PERSISTENT_DATA_DIRECTORY`: the absolute mount directory.
- `BALABASE_REQUIRE_PERSISTENT_STORAGE=true`: make startup fail unless every
  configured BalaBase data path is contained by that directory.

All database and file paths must be placed beneath the declared directory. This
includes authentication databases, project and core databases, file metadata,
file content, quotas, migration audit/history, backup artifacts, and backup
manifests. Existing per-service path variables remain supported; they must point
inside the declared directory when enforcement is enabled.

For example, if the hosting provider has attached a persistent volume at
`/var/data`, set the persistent directory to `/var/data/balabase` and set the
existing `BALABASE_*_DATABASE_PATH`, `BALABASE_FILES_STORAGE_PATH`,
`BALABASE_BACKUP_DIRECTORY`, and `BALABASE_BACKUP_MANIFEST_PATH` values to
locations beneath it.

Do not enable enforcement until the hosting volume is actually attached and
all paths have been checked. This setting does not create a volume, change a
hosting plan, migrate existing databases, or copy existing user data.

## Health reporting limits

The `/health` response includes a `persistence` assessment with:

- `configured`: all known data paths are inside the declared directory.
- `outsidePaths`: names of any configured paths outside that directory.
- `required`: whether startup enforcement is enabled.
- `mountVerified`: always `false`.

This is deliberately a configuration-only check. It does not prove that the
directory is mounted, backed by durable storage, replicated, or protected by
provider snapshots. Those properties must be verified separately with the
hosting provider and a real restart/redeploy persistence test.

Without the directory setting, BalaBase reports persistence as unconfigured.
It does not claim local storage is durable.
