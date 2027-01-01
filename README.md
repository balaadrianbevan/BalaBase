# BalaBase

BalaBase is an independently developed backend platform. Its current foundation provides authentication, project-scoped authorization, a SQLite-backed database API, file storage, and controlled database-shard migration and recovery services.

## Requirements

- Node.js **22.13.0 or newer** (the implementation uses the built-in `node:sqlite` API).
- npm, included with Node.js.
- npm runtime dependencies include `pg` for the opt-in PostgreSQL adapter and the AWS SDK S3 client for remote backup storage.

## Run locally

```sh
npm test
npm start
```

The test command runs the registered unit, integration, security, storage, transaction, backup, restore, sharding, and migration test suites. The Stage 17 authorization and restore-runtime tests are included in `test:phase1:additional`, which is also part of `npm test`.

The HTTP server listens on port `3000` by default. Set `PORT` and `HOST` to override the defaults.

## Main capabilities

- **Authentication and sessions:** registration, login, logout, password reset, trusted session context, and rate limiting.
- **Projects and authorization:** project-scoped access control with owner/editor/viewer permissions and deny-by-default checks.
- **Database:** SQLite remains the default. An opt-in PostgreSQL adapter now supports the core collections/records store, parameterized queries, tenant/project scoping, and provider-managed transactions. Other platform stores remain on their configured SQLite/filesystem backends.
- **File storage:** file APIs, quotas, integrity checks, reconciliation, and rate limiting.
- **Backups and recovery:** backup manifests, verification, retention, restore validation, recovery assessment, journals, and operational notifications.
- **Sharding and migration:** shard management, controlled migration execution, execution fencing, migration history, recovery assessment, and audit evidence.
- **Restore authorization:** trusted identity, request-scope validation, authorization decisions, replay/revocation controls, persistent audit records, and runtime integration.

## HTTP surface

The server exposes health and API routes including:

- `GET /health`
- `/api/auth/...`
- `/api/projects/...`
- `/api/database/...`
- `/api/storage/...`

Protected operations require trusted session authentication and the applicable project authorization. The server applies no-store response headers and request/server timeouts.

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `PORT` | HTTP port | `3000` |
| `HOST` | Bind address | `0.0.0.0` |
| `NODE_ENV` | Runtime mode; production enables secure cookies | unset |
| `BALABASE_ALLOWED_ORIGIN` | Allowed browser origin for protected cookie operations | unset |
| `BALABASE_DATABASE_PATH` | Main SQLite database | `./data/balabase-database.sqlite` |
| `BALABASE_PROJECTS_PATH` | Project/authentication database | `./data/balabase-projects.sqlite` |
| `BALABASE_FILES_DATABASE_PATH` | File metadata database | `./data/balabase-files.sqlite` |
| `BALABASE_FILES_STORAGE_PATH` | Local file mirror and recovery snapshot directory | `./data/balabase-files` |
| `BALABASE_FILE_STORAGE_PROVIDER` | File content provider: `local` (default) or explicit `tigris`/`s3`/`s3-compatible` | `local` |
| `BALABASE_FILE_STORAGE_PREFIX` | Isolated object-key prefix for remote file content | `balabase/file-objects` |
| `BALABASE_TIGRIS_ENDPOINT`, `BALABASE_TIGRIS_BUCKET`, `BALABASE_TIGRIS_ACCESS_KEY_ID`, `BALABASE_TIGRIS_SECRET_ACCESS_KEY` | Remote S3-compatible endpoint and credentials; required only when remote file storage is explicitly enabled | unset |
| `BALABASE_FILE_QUOTAS_DATABASE_PATH` | File quota database | `./data/balabase-file-quotas.sqlite` |
| `BALABASE_STORAGE_PROVIDER` | Storage provider selection | provider factory default |
| `BALABASE_STORAGE_PROVIDER_ID` | Storage provider identifier | provider factory default |\n| `BALABASE_POSTGRES_URL` | PostgreSQL connection string when `BALABASE_STORAGE_PROVIDER=postgres` | unset |\n| `BALABASE_POSTGRES_SSL` | Set to `false` only for a deliberately trusted private/local network; otherwise strict TLS verification is enabled | strict TLS |\n| `BALABASE_POSTGRES_POOL_MAX` | PostgreSQL connection pool size (1–20) | `5` |
| `BALABASE_MIGRATION_SHARDS` | JSON array describing migration shards | migrations disabled |
| `BALABASE_MIGRATION_SOURCE_SHARD_ID` | Explicit source shard identifier | migrations disabled |
| `BALABASE_MIGRATION_HISTORY_PATH` | Persistent migration history database | `./data/balabase-migration-history.sqlite` |
| `BALABASE_MIGRATION_RECOVERY_AUDIT_PATH` | Migration recovery audit database | `./data/balabase-migration-recovery-audit.sqlite` |

In production, configure `BALABASE_ALLOWED_ORIGIN`. Migration services remain disabled unless their required shard/source configuration is explicitly supplied. Do not enable migration services until the source, destination, authorization, audit, and recovery configuration has been reviewed.

## Data and operations

Keep the `data/` directory and file-storage directory on persistent storage, protect them with appropriate operating-system permissions, and include them in a tested backup plan. Do not commit database files, user uploads, credentials, or environment files.

SQLite remains the default integrated engine. PostgreSQL is currently supported only for the core collections/records database when explicitly selected; authentication, sessions, projects, file metadata, quotas, migration audit, and file contents are still stored separately. Do not switch a production deployment to PostgreSQL yet or treat this as platform-wide durable storage. Sharding and migration components provide controlled workflows; they do not imply automatic production cutover or horizontal scaling. Review [Phase 1 architecture and acceptance checks](docs/PHASE1.md) before operating recovery or migration workflows.

## Continuous integration

GitHub Actions runs `npm test` for pull requests targeting `main` and pushes to `main`. A successful workflow confirms that the registered test command passed for that commit; it does not replace deployment, load, security, or disaster-recovery validation in the target environment.

## Engineering documentation

- [Phase 1 scope and acceptance](docs/PHASE1.md)
- [System architecture](docs/ARCHITECTURE.md)
- [HTTP API reference](docs/API-REFERENCE.md)
- [Backup and restore runbook](docs/BACKUP-RESTORE.md)
- [Security baseline](docs/SECURITY.md)
- [Deployment guide](docs/DEPLOYMENT.md)
- [Operations runbook](docs/OPERATIONS.md)
- [Testing and CI](docs/TESTING.md)


## Remote file content storage

The file API can use an explicit S3-compatible object store for authoritative file bytes while retaining its local mirror for the existing snapshot/recovery workflow. The default remains local filesystem storage. To opt in, set `BALABASE_FILE_STORAGE_PROVIDER=tigris` and configure the Tigris endpoint, bucket, access key ID and secret access key in the deployment's protected environment settings. File objects use the separate `BALABASE_FILE_STORAGE_PREFIX` namespace (default `balabase/file-objects`), distinct from database backup objects. Startup fails closed if remote mode is selected with incomplete configuration. Health readiness checks the remote content provider; upload uses conditional creation and downloads verify stored size. Remote deletion is a separate object-store operation after metadata removal, so orphan reconciliation and replacement-host restore evidence remain required. Do not enable this provider until the bucket credentials and backup/restore procedures are verified.
