# PostgreSQL storage provider

## Status

The PostgreSQL adapter is an opt-in provider for the core collections and
records database. SQLite remains the default provider.

This is not yet a platform-wide storage migration. Authentication users,
sessions, projects, migration audit data, and file contents still use their
existing configured stores. PostgreSQL file metadata and quota adapters have
been implemented and are covered by a disposable real-PostgreSQL integration
test, but their production/runtime cutover is blocked pending platform-wide
backup and restore support. Do not mark Phase 1 durable-storage acceptance
complete on the basis of these adapters.

## Runtime configuration

The server deliberately refuses to start in every environment when
PostgreSQL is selected. This fail-closed guard remains until all platform
stores, file objects, backup/restore, and isolated recovery verification are
complete. The adapter and file metadata/quota stores are exercised through
isolated tests only. Do not remove that guard until the full acceptance gates
are implemented and verified.

Only configure a non-production test environment after a dedicated disposable
database has been provisioned and its access policy reviewed.

Required environment variables:

- `BALABASE_STORAGE_PROVIDER=postgres`
- `BALABASE_POSTGRES_URL` — private PostgreSQL connection URL
- `BALABASE_POSTGRES_SCHEMA` — optional schema name; defaults to `balabase`

Optional environment variables:

- `BALABASE_POSTGRES_POOL_MAX` — connection pool size, integer 1–20; defaults to 5
- `BALABASE_POSTGRES_SSL=false` — disables TLS only outside production, for local development

Never place connection URLs or passwords in source control, logs, issue comments,
or chat messages. Configure secrets only through the hosting provider's
private environment-variable interface.

The adapters validate the schema identifier and create their tables inside
that schema. They do not automatically copy SQLite records. A controlled,
restartable file metadata/quota migration utility is available:
`npm run migrate:file-storage:postgres` performs a read-only dry run.
Apply mode requires `--apply`, `BALABASE_MIGRATION_WRITES_PAUSED=true`,
and (in production) `BALABASE_ALLOW_STORAGE_MIGRATION=true`. The source
SQLite databases are opened read-only and are never deleted. The migration
does not copy file bytes or migrate users, sessions, projects, or audit stores.
Run only in a maintenance window after taking verified backups.

## Transaction and tenant behavior

- SQL values are parameterized.
- User, project, collection, and record scopes are included in reads and writes.
- Collection and record writes are transactional, including when called directly.
- Core database transactions share one checked-out PostgreSQL client through
  asynchronous request context.
- Rollback failures cause the affected client to be discarded from the pool.
- PostgreSQL durability settings are inspected, but the adapter deliberately
  reports `durabilityReady: false`: database flags alone do not prove that
  the hosting provider's disks, replication, backups, or recovery guarantees
  are durable.

## Verification

The normal repository test suite includes:

- fake-pool adapter contract tests;
- core database provider-transaction tests;
- a real PostgreSQL integration test, enabled only in the CI workflow against
  its disposable `balabase_test` service database;
- real PostgreSQL file metadata/quota integration tests covering tenant
  isolation, quota enforcement under concurrent reservations, commit/cancel,
  expiry cleanup, reconciliation, and quota updates.

The live integration test creates a random isolated schema and removes it
after the test. It covers tenant isolation, CRUD, transaction commit/rollback,
and database health. A successful CI test is not a production restore drill,
a hosting durability proof, or authorization to switch the staging service.

## Not yet implemented

- migration and reconciliation of all seven platform databases;
- PostgreSQL-backed auth, session, project, and migration-audit stores;
- inclusion of PostgreSQL tables in platform backup/restore and the Tigris
  isolated restore drill;
- durable file-object storage integration (file bytes still use the local
  filesystem);
- cross-store consistency and backup orchestration;
- production-grade migration cutover and rollback;
- independent security review and persistent-host restore drill.
