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

**Repository implementation status:** complete for the automated Phase 1 software scope on commit `f0375f3d77ddb5cf65835cf830d76c9d898f79a1`. The complete GitHub Actions run #938 passed. The repository audit found 244 test files, no unregistered tests, no uninvoked test scripts, and no known accidental nested source/test paths. Later deployment-preflight checks are also included in the full test command.

**Production readiness status:** not yet certified. The final checklist item requires a real deployment-environment smoke test, a backup/restore drill on isolated persistent storage, and an independent security review. These cannot be truthfully marked complete by repository CI alone.

Phase 1 is ready for completion review only when all of the following are true on the same final commit:

- [x] All intended source files are in canonical, documented locations; no accidental nested duplicate module/test paths remain.
- [x] Every maintained test file is included in the complete test command or explicitly documented as a fixture/helper.
- [x] The complete GitHub Actions workflow passes without skipped required suites.
- [x] Authentication, project authorization, tenant isolation, and fail-closed recovery behavior remain intact.
- [x] Transaction atomicity, concurrency, durability, backup verification, restore validation, and migration safety are covered by passing tests.
- [x] Deployment configuration, persistent data paths, backup/restore operations, and limitations are documented.
- [ ] Re-run the complete CI workflow on the latest PR head and record both database-test and CodeQL results.
- [ ] Verify the current branch commit is deployed to staging and run live health/authentication/API smoke checks.
- [ ] Complete an isolated database-and-file restore drill on durable persistent storage; record backup identity, integrity, restored-service checks, operator record, and measured RPO/RTO.
- [ ] Obtain an independent security review and record the reviewer, scope, findings, severity, and remediation status.

A green CI run verifies the automated repository test command. It does not, by itself, certify production scale, infrastructure redundancy, operational monitoring, or disaster recovery in a live deployment.


## Evidence log — 2026-12-27

### Automated CI

- Repository: `balaadrianbevan/BalaBase`.
- Pull request: [#2](https://github.com/balaadrianbevan/BalaBase/pull/2) (open; not merged).
- Source commit tested: `369db7013e5d5fadd7c0a3dc2eb69013455bda09`.
- GitHub Actions run: [#942 — BalaBase Database Tests](https://github.com/balaadrianbevan/BalaBase/actions/runs/52106450331).
- Workflow conclusion: **success**.
- Required job: `database-tests` — **success**.
- Workflow command: `npm test`.
- The deployment smoke-check unit suite reported 5 tests passed and 0 failed; these are tests of the checker, not a live staging endpoint.
- The deployment preflight and integration tests are included in the same workflow.

### External release gates — still outstanding

| Gate | Evidence/status |
| --- | --- |
| Staging deployment | Not performed. No staging provider, deployment target, URL, or authorized deployment credentials are configured in the repository workflow evidence available for this review. |
| Live staging smoke check | Not performed. The five passing tests above exercise mocked/local checker behavior; they do not contact a live BalaBase deployment. |
| Real backup-and-restore disaster recovery drill | Not performed. Automated backup/restore tests exist, but no isolated persistent staging volume, actual backup artifact, restored instance, measured RPO/RTO, or drill operator record has been supplied. |
| Independent security review | Not completed. Repository security documentation and automated tests are not an independent assessment. A qualified reviewer must assess the code and deployed environment and provide a findings report. |

### Acceptance decision

The automated repository CI gate is evidenced as passing on source commit `369db7013e5d5fadd7c0a3dc2eb69013455bda09`. **Phase 1 production acceptance remains blocked** until the staging deployment and live smoke test, isolated real backup/restore drill, and independent security review are completed and their evidence is added here. Re-run CI after any subsequent code change and record the final accepted commit.

A passing CI run must not be represented as proof of live deployment, durable production storage, disaster recovery, or independent security assurance.

## Evidence log — latest security and regression verification — 2026-12-27

### Current pull-request head

- Branch: `fix/phase1-normalize-nested-module-paths`.
- Commit: `dc78e091b867b2415fcd9f6f0e416d02b4352f11`.
- Pull request: [#2](https://github.com/balaadrianbevan/BalaBase/pull/2), open and unmerged.
- BalaBase Database Tests: [run #945](https://github.com/balaadrianbevan/BalaBase/actions/runs/52108266051) — completed successfully.
- CodeQL Security Analysis: [run #3](https://github.com/balaadrianbevan/BalaBase/actions/runs/52108266055) — completed successfully.

These results supersede the earlier CI evidence above for the current pull-request head. They establish that the repository's registered test workflow and CodeQL workflow passed on this commit; they do not establish live deployment or production security assurance.

### Security configuration status

- CodeQL workflow is present and its latest recorded run passed.
- Weekly Dependabot update configuration is committed in `.github/dependabot.yml`.
- Repository owner reports that Dependency graph and Dependabot alerts have been enabled in GitHub settings. This is owner-confirmed configuration, not independently verified alert inventory evidence.
- No claim is made here that the repository has zero secret, dependency, or code-scanning alerts; the alert inventories were not independently inspected as part of this evidence update.

### Remaining release gates

- [ ] Deploy to a staging environment and record the actual staging URL, deployed commit, and live health/authentication/API smoke-check results.
- [ ] Complete a backup-and-restore drill using isolated persistent storage; retain backup identity, integrity result, restored-service checks, operator record, and measured RPO/RTO.
- [ ] Obtain an independent security review and record the reviewer, scope, findings, severity, and remediation status.

**Current decision:** automated CI and CodeQL pass on the current PR head. Phase 1 production acceptance remains blocked until all three release gates above are evidenced. Do not treat mocked smoke-check tests or component-level restore tests as substitutes for those real-world activities.


## Evidence log — automated core database backup runtime integration — 2026-12-27

The backend now starts independent scheduled, integrity-verified backups for seven baseline SQLite stores: core records, users, sessions, projects, file metadata, file quotas, and migration recovery audit. When migration services are enabled, migration history, execution coordination, and destination-shard databases are added. Each store has a separate backup directory and manifest. The service records verified backup metadata, applies retention, exposes scheduler state at `/health`, and waits for active backup work during graceful shutdown.

- Backup scope reported by health: `registered_sqlite_databases` (seven configured stores).
- Backup persistence reported by health: `persistentStorageConfigured: false` until a durable external volume is configured and validated.
- The new runtime test is registered in `npm test`.
- The server storage-provider integration test verifies that the backup scheduler is visible and correctly scoped.

This integration now creates a verified uploaded-file content snapshot linked to the corresponding file-metadata database backup. A safe isolated file-content restore helper verifies the snapshot before copying into a new, empty destination directory. Database stores are still backed up separately, not as one atomic cross-database snapshot. No live persistent-volume restore drill has been completed. A real isolated restore drill and independent security review remain release gates. Do not mark Phase 1 production-ready based on this code integration or CI alone.


## Evidence log — linked file-content restore support — 2026-12-27

The file-content snapshot service now validates the snapshot manifest, the paired file-metadata database hash, each stored file's size and SHA-256 digest, and the exact snapshot directory contents before restoration. It can restore files only into a new destination directory that does not overlap the live source-storage or backup paths. Existing destinations are never overwritten. Failed restores remove the incomplete destination directory.

This is an isolated restore component, not proof of a completed service-wide restore drill. The database and file-content restore steps must still be validated together against a durable staging volume.
