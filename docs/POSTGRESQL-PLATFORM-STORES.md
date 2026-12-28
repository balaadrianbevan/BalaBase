# PostgreSQL platform stores

This change introduces PostgreSQL implementations for the account, session and project store contracts.

## Safety boundaries

- A trusted caller injects a configured node-postgres pool. This module never reads environment variables or secrets.
- SQL values are parameterized. Schema identifiers are validated before interpolation.
- Password hashes retain the existing BalaBase scrypt format. Public user objects never expose password hashes.
- Session rows contain SHA-256 token hashes only; raw session tokens are never persisted.
- Project creation inserts the project and owner membership in one PostgreSQL transaction.
- Project membership roles are constrained to owner, editor and viewer. The owner role cannot be changed through the member-role API.
- The SQLite authentication runtime remains the default. These adapters are not yet wired into the live application.

## Required next integration

The application composition layer must inject one managed pool into all three stores, add lifecycle ownership and health reporting, and prove registration/login/session revocation/project authorization against PostgreSQL. Existing SQLite data must be migrated with count and identity reconciliation before switching any runtime. Do not enable the PostgreSQL runtime until those gates pass.

## Recovery note

A PostgreSQL connection is not itself proof of durable recovery. Production acceptance still requires durable provider configuration, independent backups, tested restoration, authenticated application checks, and measured RPO/RTO.

## Verification added

The database workflow now includes the measured-recovery branch and runs the PostgreSQL platform-store suite against its disposable PostgreSQL 16 service. Real-server coverage exercises user credentials and updates, hashed session lifecycle, project membership permissions, and project CRUD. Staging smoke checks are skipped on this feature branch because Render staging is not deployed from it.

PostgreSQL BIGINT timestamps are converted to JavaScript numbers to preserve the existing SQLite store contract. Project creation waits for schema initialization before opening its transaction.


## Authentication-service integration

The authentication-system composition now accepts injected user, session and project stores while retaining SQLite defaults. Its health check awaits asynchronous providers and supports both the SQLite project-store health object and boolean health responses. A disposable PostgreSQL integration test exercises registration, login, trusted session validation, owner authorization, health checks and logout/revocation. This composition is verified in CI but is not yet activated by the live server.


## Migration recovery audit storage

A PostgreSQL append-only audit-store implementation now mirrors the SQLite audit contract: explicit event/decision/outcome allowlists, bounded metadata, actor-and-project-scoped retrieval, pagination, counts, and database-enforced update/delete immutability. Its real-server integration test uses only the disposable CI PostgreSQL database. The live server still selects SQLite for this audit store until the complete PostgreSQL runtime and backup composition is approved.


## Existing SQLite account/project data migration

`npm run migrate:auth-platform:postgres` performs a read-only dry run for users, hashed sessions, projects, project memberships and migration recovery audit rows. Apply mode requires `--apply` and `BALABASE_MIGRATION_WRITES_PAUSED=true`; production additionally requires `BALABASE_ALLOW_STORAGE_MIGRATION=true`. The script opens SQLite sources read-only, checks integrity, copies in one PostgreSQL transaction, detects conflicting existing rows and verifies every migrated row. It is restartable and never deletes or modifies source data. Core database and file metadata/quota migration remain separate controlled migration paths.


## Safe SQLite account/project migration

Run `npm run migrate:auth-platform:postgres` first in dry-run mode. It reads the SQLite user, session, project and migration-audit databases without modifying them, validates SQLite integrity, initializes the destination schema, and reports source row counts. It does not copy rows unless `--apply` is supplied.

Apply mode requires a confirmed write pause through `BALABASE_MIGRATION_WRITES_PAUSED=true`; production additionally requires `BALABASE_ALLOW_STORAGE_MIGRATION=true`. It copies in a single PostgreSQL transaction, preserves source files, detects conflicting existing IDs/unique values, and verifies each copied row. Re-running is idempotent for identical rows. Do not run apply mode against the live staging service until a durable destination is provisioned, backups are verified, and writes can be paused safely.


## Core database migration

`npm run migrate:core:postgres` performs a read-only dry run for core collections, records and the existing SQLite committed-write watermark. Apply mode requires `--apply` and `BALABASE_MIGRATION_WRITES_PAUSED=true`; production additionally requires `BALABASE_ALLOW_STORAGE_MIGRATION=true`. The source is integrity-checked, copied in one PostgreSQL transaction, checked row-by-row, and retained unchanged. This preserves the existing watermark record, but PostgreSQL committed-write watermark recording still needs its own runtime implementation and independent checkpoint before true RPO can be measured.
