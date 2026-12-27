# Phase 1 — Backend and database foundation

## Scope

Phase 1 establishes the backend foundation that later BalaBase products depend on. The current repository contains implementations and tests across these areas:

1. Authentication, trusted sessions, project identity, and project-scoped authorization.
2. HTTP API routing, request validation, origin checks, rate limiting, and server lifecycle.
3. SQLite storage, schema initialization, durability checks, serialized reads/writes, transaction management, and failure containment.
4. File metadata/content storage, quotas, integrity verification, and reconciliation.
5. Database transactions, concurrency control, tenant/project isolation, and mixed-workload stress coverage.
6. Backup creation, manifests, verification, retention, restore validation, and recovery drills.
7. Shard management, migration planning/execution controls, execution fencing, history, and recovery/audit evidence.
8. Restore authorization, trusted-principal validation, request/resource binding, replay prevention, revocation, persistent audit, and runtime/server integration.

## Runtime and storage

- Node.js 22.13.0 or newer is required because the SQLite adapter uses `node:sqlite`.
- SQLite is the currently integrated database provider.
- The default main database is `./data/balabase-database.sqlite`; the server uses separate paths for projects, file metadata, quotas, migration history, and migration recovery audit.
- Configure persistent volumes and file permissions before running outside a disposable development environment.
- Production deployments must set `BALABASE_ALLOWED_ORIGIN`; production mode enables secure cookies.

## Safety boundaries

- Authentication and project authorization must use trusted server-side context, not client-supplied user IDs or roles.
- Protected actions must fail closed when identity, permission, scope, replay, revocation, or audit checks cannot be verified.
- Shard migration remains opt-in and requires explicit shard/source configuration.
- Migration tooling does not automatically reroute application traffic, cut over reads/writes, or delete the source database.
- Restore operations must use verified backups and authorization/recovery gates; never treat a successful file copy as proof of a valid restore.

## Verification

Run the complete registered suite from the repository root:

```sh
npm test
```

The command includes the standard database, authentication, API, storage, transaction, backup, recovery, sharding, migration, and restore suites, plus the additional Stage 17 authorization/runtime tests. GitHub Actions runs this same command for pull requests targeting `main` and pushes to `main`.

For a targeted suite, run its corresponding npm script from `package.json`, for example:

```sh
npm run test:database
npm run test:authentication-api
npm run test:sqlite-adapter
npm run test:database-transaction-manager
npm run test:database-backup-restore
npm run test:phase1:storage-database-shard-manager
npm run test:phase1:additional
```

## Phase 1 acceptance checklist

**Repository implementation status:** complete for the automated Phase 1 software scope. The current repository audit and full CI run are recorded below. Production readiness is not yet certified.

Phase 1 production acceptance requires all of the following evidence on the same final commit:

- [x] All intended source files are in canonical, documented locations; no accidental nested duplicate module/test paths remain.
- [x] Every maintained test file is included in the complete test command or explicitly documented as a fixture/helper.
- [x] The complete GitHub Actions workflow passes without skipped required suites.
- [x] Authentication, project authorization, tenant isolation, and fail-closed recovery behavior remain intact.
- [x] Transaction atomicity, concurrency, durability, backup verification, restore validation, and migration safety are covered by passing tests.
- [x] Deployment configuration, persistent data paths, backup/restore operations, and limitations are documented.
- [x] Re-run the complete CI workflow on the latest PR head and record database-test and CodeQL results.
- [x] Verify the current PR head's staging deployment responds successfully to the live health contract.
- [ ] Verify the deployed staging commit matches the latest PR head and run live authentication and API smoke checks.
- [ ] Complete an isolated database-and-file restore drill on durable persistent storage; record backup identity, integrity, restored-service checks, operator record, and measured RPO/RTO.
- [ ] Obtain an independent security review and record the reviewer, scope, findings, severity, and remediation status.

A green CI run verifies the automated repository test command. A live health response verifies only the health endpoint; neither proves production scale, infrastructure redundancy, operational monitoring, or disaster recovery.

## Evidence log — current PR head — 2026-12-27

- Repository: `balaadrianbevan/BalaBase`.
- Branch: `fix/phase1-normalize-nested-module-paths`.
- Commit: `61d544d5be09e452ee2e1e0b48340d5fa6d6f946` (baseline before the deployment-identity change).
- Pull request: [#2](https://github.com/balaadrianbevan/BalaBase/pull/2), open and unmerged.
- Full database test workflow: [run #974](https://github.com/balaadrianbevan/BalaBase/actions/runs/52128225695) — **success**.
- CodeQL Security Analysis: [run #29](https://github.com/balaadrianbevan/BalaBase/actions/runs/52128225685) — **success**.
- Repository audit within the full workflow: **250 test files registered; no known nested-path patterns**.
- Live staging health: the workflow verified `https://balabase-staging.onrender.com/health` returned HTTP 200 with `status: operational`.
- The baseline workflow also ran read-only unauthenticated boundary probes against authentication, projects, and file storage; all three were required to return HTTP 401 without cookies or credentials.
- The baseline health payload did not expose the deployed commit SHA, so the workflow could not yet prove that Render was running the exact PR-head revision. The six-file deployment-identity change is prepared separately and its live verification remains pending until its checks run.

## Remaining external release gates

| Gate | Current evidence |
| --- | --- |
| Latest PR CI and CodeQL | Passed on commit `32793da21d4feadedbba684fd39ed9426c6ab96f`. |
| Live staging health | Passed on the staging URL for baseline commit `61d544d5`. |
| Live authentication/API boundary checks | Baseline workflow verified three unauthenticated endpoints returned HTTP 401; no authenticated user journey has been tested. |
| Exact deployed commit identity | Pending the deployment-identity change and a successful live workflow run on its updated PR head. |
| Durable database-and-file restore drill | Not completed. Render Free uses ephemeral local storage; no durable isolated volume, restored service, measured RPO/RTO, or operator record is available. |
| Independent security review | Not completed. Automated CodeQL is not an independent review of application design or deployed infrastructure. |

**Acceptance decision:** Phase 1 automated repository verification and live health verification are passing. Production acceptance remains blocked by the durable restore drill and independent security review. Live authentication/API boundary checks and deployed-commit identity verification are also required before release.
