# PostgreSQL storage provider

## Status

The PostgreSQL adapter is an opt-in provider for the core collections and
records database. SQLite remains the default provider.

This adapter is not yet a platform-wide storage migration. Authentication
users, sessions, projects, file metadata, file quotas, migration audit data,
and file contents still use their existing configured stores. Do not mark
Phase 1 durable-storage acceptance complete on the basis of this adapter.

## Runtime configuration

The adapter is currently for isolated development and CI verification.
The server deliberately refuses to start in production when PostgreSQL is
selected because the platform-wide backup/restore pipeline and all-store
migration have not been completed. Do not remove that guard until those
acceptance gates are implemented and verified.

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

The adapter validates the schema identifier and creates its tables inside that
schema. It does not modify SQLite files or copy existing records. Do not point
it at production until a separate, reviewed migration tool has been designed
and tested.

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
  its disposable `balabase_test` service database.

The live integration test creates a random isolated schema and removes it
after the test. It covers tenant isolation, CRUD, transaction commit/rollback,
and database health. A successful CI test is not a production restore drill,
a hosting durability proof, or authorization to switch the staging service.

## Not yet implemented

- migration and reconciliation of all seven platform databases;
- PostgreSQL-backed auth, session, project, file metadata, quota, and audit stores;
- durable file-object storage integration;
- cross-store consistency and backup orchestration;
- production-grade migration cutover and rollback;
- independent security review and persistent-host restore drill.
