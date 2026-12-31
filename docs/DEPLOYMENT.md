# BalaBase Deployment Guide

## Runtime

- Node.js 22.13.0 or newer.
- npm bundled with Node.js.
- SQLite through Node.js `node:sqlite` by default.\n- PostgreSQL client `pg` for the opt-in core database adapter.\n- AWS SDK S3 client for configured remote backup storage.
- A persistent writable volume for database files and file content.

Install dependencies if the project later declares any, then run:

```sh
npm test
npm start
```

The package declares third-party runtime dependencies. Run the full test command against the exact commit intended for deployment. CI starts a disposable PostgreSQL 16 service for the real-server adapter integration test; that test is restricted to the database named `balabase_test`.

## Required production configuration

Set these values in the deployment environment, not in committed files:

- `NODE_ENV=production`
- `BALABASE_ALLOWED_ORIGIN=https://your-actual-application-origin`
- `PORT` to the assigned service port, if required by the platform.
- `HOST` to the platform-required bind address.
- Persistent paths for the main database, project/authentication database, file metadata database, file quota database, file content directory, and migration recovery audit database.\n\nOptional core-database PostgreSQL configuration (not a platform-wide migration):\n\n- `BALABASE_STORAGE_PROVIDER=postgres`\n- `BALABASE_POSTGRES_URL` containing the PostgreSQL connection string, configured privately in the deployment environment.\n- `BALABASE_POSTGRES_POOL_MAX` from 1 to 20 (default 5).\n- TLS certificate verification is enabled by default. Do not set `BALABASE_POSTGRES_SSL=false` except on a deliberately trusted private/local network.\n\n**Do not enable this PostgreSQL option for production yet.** It moves only the core collections/records database. Authentication, sessions, projects, file metadata, quotas, migration audit, and file contents remain on their existing stores. PostgreSQL backup/restore integration and migration of all platform stores are still required before it can satisfy the durable-storage acceptance gate.

The server currently defaults to port 3000 and host 0.0.0.0. Confirm platform networking and firewall rules before exposing the service.

## Data persistence

The default data paths are documented in the root README. Mount persistent storage at the paths used by the process. Back up both SQLite database files and the file-content directory using a coordinated procedure. Protect the volume with least-privilege filesystem permissions.

Do not place database files, uploaded user content, backups, credentials, or environment files in the Git repository.

## Network and TLS

Place the service behind a trusted HTTPS reverse proxy or managed TLS edge. Configure the exact allowed browser origin. Restrict direct access to the application port so clients cannot bypass the TLS edge or network policy.

## Pre-deployment gate

- Run `npm test` on the release commit.
- Confirm the service starts with production configuration and refuses missing required production origin configuration.
- Confirm `GET /health` reports healthy dependencies.
- Verify registration/login/logout and project-scoped authorization using test accounts.
- Verify file upload/download and quota enforcement using non-production data.
- Complete a backup and restore drill into an isolated location.
- Review logs, access controls, storage permissions, TLS, firewall rules, and recovery ownership.

A successful GitHub Actions run is not a deployment approval. Complete the environment checks above before routing real users to the service.

## Automated deployment checks

Before starting a production deployment, run:

```sh
npm run deployment:preflight
```

This validates the Node.js version, production mode, HTTPS browser origin, strictly numeric port, host formatting, configured storage path values, and explicitly requested shard migration JSON (including a non-empty array and source shard ID). It does not prove that shard IDs exist in the configured topology, create directories, change permissions, inspect disk capacity, or prove that mounted volumes are persistent.

After deploying to a non-production environment with HTTPS, run:

```sh
BALABASE_SMOKE_BASE_URL=https://your-staging-api.example.com npm run deployment:smoke
```

The smoke check performs a read-only GET request to `/health`. It requires HTTP 200 and the JSON fields `success: true`, `service: "BalaBase"`, and `status: "operational"`. It does not create accounts or write test data.

A passing smoke check does not replace authentication/project authorization tests, file upload/download tests, a real isolated backup/restore drill, or an independent security review.
