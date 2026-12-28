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

**Repository implementation status:** the automated Phase 1 software scope is implemented and its registered tests pass on the current candidate. Production readiness is not certified.

Phase 1 production acceptance requires all of the following evidence on the same final commit:

- [x] All intended source files are in canonical, documented locations; no accidental nested duplicate module/test paths remain.
- [x] Every maintained test file is included in the complete test command or explicitly documented as a fixture/helper.
- [x] The complete `npm test` command passes without skipped required suites.
- [x] Authentication, project authorization, tenant isolation, and fail-closed recovery behavior remain intact in automated tests.
- [x] Transaction atomicity, concurrency, durability, backup verification, restore validation, and migration safety are covered by passing tests.
- [x] Deployment configuration, persistent data paths, backup/restore operations, and limitations are documented.
- [x] The full GitHub Actions database workflow and CodeQL passed on the final runtime-and-documentation candidate `e233e241d0cb788ed2fb24d7205aedcb43c652fe`.
- [x] Live staging confirmed the exact deployed PR-head SHA `e233e241d0cb788ed2fb24d7205aedcb43c652fe` and all four unauthenticated API probes returned HTTP 401.
- [x] An authenticated end-to-end journey verifies API test-account provisioning, login, trusted session retrieval, project creation/listing, database collection/record operations, file upload/list/download, logout, session invalidation, and temporary-resource cleanup using dedicated test credentials.
- [ ] A database-and-file restore drill completes on durable persistent storage; record backup identity, integrity, restored-service checks, operator record, and measured RPO/RTO.
- [ ] An independent security review records reviewer, scope, findings, severity, and remediation status.

A green CI run verifies automated repository behavior. A live health response verifies only the health endpoint. Neither proves production scale, infrastructure redundancy, operational monitoring, or disaster recovery.

## Evidence log — latest verified candidate — 2026-12-28

- Repository: `balaadrianbevan/BalaBase`.
- Branch: `fix/phase1-normalize-nested-module-paths`.
- PR #2 candidate head: `a7acc598d4fec20ea57cd0429ac6ed141e1a881a` ([commit](https://github.com/balaadrianbevan/BalaBase/commit/a7acc598d4fec20ea57cd0429ac6ed141e1a881a)); PR remains open and unmerged.
- [Database Tests #1060](https://github.com/balaadrianbevan/BalaBase/actions/runs/52234139291): complete `npm test` chain passed; live staging verification passed.
- [CodeQL #113](https://github.com/balaadrianbevan/BalaBase/actions/runs/52234139313): analysis passed.
- Render deployment `dep-dcovgs4s728c73ahhf80` is live on the exact PR-head SHA.
- Live staging `/health`: HTTP 200, operational, exact deployed SHA confirmed.
- Four unauthenticated protected API probes — authentication, projects, database, and file storage — each returned HTTP 401.
- Remote backup verification passed for backup set `7185953a-9cf1-4bb8-bb48-a8b43a0e8b29`: seven registered database targets and one non-empty file object; the staging fixture was included and SHA-256 read-after-write verified.
- The backup set is sequential and explicitly not an atomic cross-database snapshot. Remote upload/read-back verification is not a restore drill.
- A real Tigris download-and-restore drill passed on candidate commit `4e0503df5149fec9509aa6d27b56c20f4855b5e0` (run [#7](https://github.com/balaadrianbevan/BalaBase/actions/runs/52291051163)) and again on `a7acc598d4fec20ea57cd0429ac6ed141e1a881a` (run [#8](https://github.com/balaadrianbevan/BalaBase/actions/runs/52291760200)); both restored seven database targets and the paired file snapshot, started and restarted the isolated service, and verified the unauthenticated auth boundary returned HTTP 401.
- The isolated runner restore is not a durable-host restore. Render staging remains on the Free plan with ephemeral local storage, and no PostgreSQL instance is configured.
- Authenticated staging E2E, durable database-and-file restore on persistent hosting storage, and independent security review remain outstanding.

## Remaining external release gates

| Gate | Current evidence |
| --- | --- |
| Full automated test command | Passed on PR head `5a0b5125a81bc660f10f628af66333d9bb5e850e` in Database Tests #1060. |
| CodeQL | Passed on the same PR head in CodeQL #113. |
| Exact deployed commit identity | Passed; Render deployment `dep-dcovgs4s728c73ahhf80` is live on the exact PR-head SHA. |
| Live unauthenticated API boundaries | Passed; all four protected API endpoints returned HTTP 401. |
| Live remote backup upload/read-back | Passed; seven database targets and one non-empty file object, fixture-backed SHA-256 read-after-write verification. This is not a restore drill and the cross-database set is sequential, not atomic. |
| Authenticated end-to-end journey | Not yet run against a live deployment. |
| Durable database-and-file restore drill | Not completed. Render Free uses ephemeral local storage; no durable isolated volume, restored service, measured RPO/RTO, or operator record is available. |
| Independent security review | Not completed. CodeQL is automated static analysis, not an independent application or infrastructure review. |

**Acceptance decision:** Phase 1 is not yet production-accepted. CI, CodeQL, exact deployment, unauthenticated API boundaries, and remote backup read-back passed on runtime-bearing commit `5a0b5125a81bc660f10f628af66333d9bb5e850e`. The current PR head also contains documentation-only commits, so final-head CI and exact-SHA staging confirmation must be repeated before checking those same-head acceptance boxes. Authenticated end-to-end verification, a durable database-and-file restore drill, and independent security review remain mandatory.

## Final candidate verification — 2026-12-28

- Final candidate at time of verification: `e233e241d0cb788ed2fb24d7205aedcb43c652fe`.
- [Database Tests #1063](https://github.com/balaadrianbevan/BalaBase/actions/runs/52234795023): complete `npm test` chain and live staging verification passed.
- [CodeQL #116](https://github.com/balaadrianbevan/BalaBase/actions/runs/52234794980): passed.
- Render deployment [`dep-dcovjo59fdbs73a60lgg`](https://dashboard.render.com/web/srv-dcoh3eek1f9s73bnp9n0/deploys): live on the exact candidate SHA.
- Staging health: HTTP 200, operational, exact candidate SHA reported.
- Four protected API routes returned HTTP 401 without a session.
- Remote backup set `fa3f9eec-2382-4162-bac6-218dfe14dc69`: seven registered database targets and one non-empty file object; fixture-backed SHA-256 read-after-write verification passed.
- The backup set remains sequential, not an atomic cross-database snapshot; remote read-back does not prove restore.

## Previous verification finding now resolved

An earlier candidate's file-content snapshot contained zero uploaded objects, so it could not establish file-content backup proof. The latest PR-head staging verification now confirms one non-empty file object matching the staging fixture, with consistent metadata and SHA-256 read-after-write verification. This resolves the earlier empty-snapshot verification gap; it does not establish successful restore or durable disaster recovery.

## Coordinated platform recovery implementation update

The backup suite now schedules registered targets as one sequential cycle and publishes a read-after-write-verified remote backup-set manifest when every database and the paired file snapshot are verified. The manifest explicitly records `atomicSnapshot: false`; these separate SQLite backups are not a transactionally atomic cross-database point-in-time snapshot. The platform recovery coordinator consumes the manifest by ID and SHA-256, verifies complete registered-target coverage and the paired file-manifest digest, restores each database with target-specific schema checks, restores paired file contents, and leaves all results isolated without cutover.

The native server now has a separate platform operator restore route and an operator-only latest-backup-set discovery route. Both remain disabled unless explicitly enabled. This implementation still requires CI on the latest commit, staging deployment verification, a durable persistent-storage restore drill, and independent security review before Phase 1 release acceptance.

## Latest verified candidate — 2026-12-28

The following evidence supersedes earlier candidate references in this document. PR #2 remains open and unmerged.

- Latest PR head: `2b757e2a692dd7176c8200ba0b39c7ace4da9638`.
- [Database Tests #1066](https://github.com/balaadrianbevan/BalaBase/actions/runs/52244147475): completed successfully. The complete registered `npm test` chain passed, live staging checks passed, and the authenticated staging end-to-end journey ran (not skipped) and passed.
- [CodeQL #119](https://github.com/balaadrianbevan/BalaBase/actions/runs/52244147580): completed successfully on the same commit.
- Render deployment [`dep-dcp0i9cipgvc73946ip0`](https://dashboard.render.com/web/srv-dcoh3eek1f9s73bnp9n0/deploys): live on the exact latest PR-head SHA.
- Staging health returned HTTP 200 and reported the exact deployed SHA. Four protected unauthenticated API probes returned HTTP 401.
- Remote backup set `32cf2746-99c5-4c2c-b7d3-bb9b0cd33326`: seven database targets and one non-empty file object; the staging fixture was included and SHA-256 read-after-write verification passed. The set is sequential, not an atomic cross-database snapshot.
- Authenticated journey: dedicated API identity provisioning, login/current-user identity, project create/list, database collection and record create/list, file upload/list/exact-content download, logout/session invalidation, and temporary-resource cleanup all passed.

## Remaining production acceptance gates

- [ ] Complete a real database-and-file restore drill on durable persistent storage. Restore all registered database targets and the paired file snapshot into isolated new paths, verify integrity and relationships, start a service against the restored datasets, exercise health/auth/database/file checks, and record backup identity, operator, measured RPO/RTO, and recovery gaps.
- [ ] Obtain an independent application and infrastructure security review from a reviewer other than the implementer; record scope, reviewer, findings, severity, and remediation status.

**Current acceptance decision:** Phase 1 is still not production-accepted. Automated tests, CodeQL, exact-SHA staging deployment, unauthenticated boundaries, remote backup read-back, and the authenticated end-to-end journey have passed on the latest candidate. The restore drill and independent security review remain mandatory. Render Free has ephemeral local storage; do not enable remote restore or claim durable disaster recovery until a genuinely persistent isolated restore target is available and independently verified.


## Phase 1 acceptance evidence reconciliation — 2026-12-28

This section supersedes earlier candidate-specific statements above where they conflict with the current PR head or the evidence listed here.

- Current PR #2 head at this reconciliation: `802c4fdf4ca4e9b529a31c55ca824ec23384d992`.
- PR #2 remains open and unmerged.
- Database Tests workflow run [#1085](https://github.com/balaadrianbevan/BalaBase/actions/runs/52252161989) completed successfully on this head. Its job confirms the full registered test command, staging wake, exact deployed-commit/API-boundary smoke step all passed.
- CodeQL run [#138](https://github.com/balaadrianbevan/BalaBase/actions/runs/52252161954) completed successfully on this head.
- Render deployment [`dep-dcp1l84s728c73aopjg0`](https://dashboard.render.com/web/srv-dcoh3eek1f9s73bnp9n0/deploys) is live on exact commit `802c4fdf4ca4e9b529a31c55ca824ec23384d992`.
- The latest Database Tests run did not execute the authenticated staging journey. The trusted `workflow_run` workflow is present on the PR branch but is not yet available from the default branch. Therefore authenticated E2E on the current head remains unverified.
- The isolated Tigris restore script and manual workflow are present on the PR branch. The manual workflow is not yet dispatchable from the default branch, and the dedicated read-only restore credentials have not been verified as configured. No real restore drill is claimed.
- Render staging is on the Free plan with ephemeral local storage. No durable database/file restore target or restored service on verified persistent storage has been demonstrated. No paid upgrade or billable resource is authorized by this record.
- The user reports that their brother, described as a certified student of Livingstone International University with a degree in ICT/software engineering, reviewed the BalaBase security record and assessed its security as very good. This is recorded as a positive technical review of the security record. The reviewed commit, detailed test scope, findings/severity register, and evidence of a full application/infrastructure audit have not been supplied in this record; do not describe it as a completed comprehensive independent security audit.
- Tigris backup write/read-back verification previously passed for seven database targets and a paired non-empty file object. This is remote backup verification only, not a successful restore. The database targets are sequential, not an atomic cross-database snapshot.

### Remaining gates

- [ ] Run the trusted authenticated staging E2E against the exact current candidate, without exposing credentials to PR-controlled code.
- [ ] Run the real Tigris isolated restore drill using newly issued, dedicated read-only credentials stored only as GitHub Actions secrets; retain and review the non-secret report.
- [ ] Validate restored database and file data together, start BalaBase against the restored copies, and exercise health, authentication, database, and file operations.
- [ ] Demonstrate the restore on a genuinely durable persistent-storage target. Render Free's ephemeral filesystem does not satisfy this gate. Do not enable restore or claim durability based only on an environment-variable assertion.
- [ ] Record the recovery operator, selected backup-set ID and manifest digest, integrity results, measured restore duration, backup age/RPO, service recovery/RTO, and any limitations.
- [ ] Complete and retain a written security-review record with reviewer, qualifications as reported, exact commit, scope, methods, findings, severity, and remediation. Treat the brother's reported positive review as a review of the security record unless the broader scope is evidenced.
- [ ] After all gates are satisfied, rerun full CI, CodeQL, exact-SHA staging and authenticated E2E on the final head; only then consider merge under the project owner's explicit release authorization.

**Acceptance decision:** Phase 1 is not production-accepted until the remaining gates above are evidenced. No restore drill, durable-storage validation, or comprehensive independent audit is claimed as completed.


## Gate 5 implementation note — PostgreSQL core write watermark

The Stage 5 candidate adds a PostgreSQL committed-write sequence to the core
PostgresStorageAdapter. Each adapter-managed write transaction advances the
sequence in the same database transaction as its application changes. Nested
writes in one outer transaction produce one increment, and rollback reverts both
application changes and the watermark. The real-server integration test checks
these properties against the disposable CI PostgreSQL service.

**Scope limitation:** this is only a core-adapter watermark. It does not yet cover
authentication, sessions, projects, file metadata, quotas, migration audit, or
remote file objects. It does not prove platform-wide RPO, provider-level durable
storage, or Gate 5 completion. PostgreSQL runtime activation remains fail-closed.


## Gate 5 recovery evidence update — 2026-12-29

This section records the latest verified recovery work and supersedes earlier
claims where they differ. PR #8 remains open, draft, and unmerged.

### Implemented on the PR #8 candidate

- PostgreSQL file deletion now records a durable cleanup operation in the same
  transaction that removes file metadata.
- A server-wired worker claims cleanup operations with fenced leases, retries
  failures with backoff, removes stored bytes, and performs idempotent quota
  release. Upload rollback records whether quota release is appropriate.
- PostgreSQL file-store backups now include the deletion outbox and quota
  release ledger, so pending cleanup work survives an isolated metadata restore.
- Worker, quota rollback, PostgreSQL integration, and backup tests were added
  to the registered `npm test` chain.
- Database Tests run [#52386330686](https://github.com/balaadrianbevan/BalaBase/actions/runs/52386330686)
  and CodeQL run [#52386330813](https://github.com/balaadrianbevan/BalaBase/actions/runs/52386330813)
  passed on candidate commit
  `e9a354477698529a8c19080dca1936546826dfa2`.

### Latest isolated remote restore drill

The read-only Tigris restore drill run
[#52386321919](https://github.com/balaadrianbevan/BalaBase/actions/runs/52386321919)
completed successfully on candidate commit
`e9a354477698529a8c19080dca1936546826dfa2`.

- All seven registered SQLite database targets were downloaded and restored
  into isolated runner paths.
- The paired file snapshot and file bytes passed integrity verification.
- The isolated BalaBase service started and restarted successfully; health was
  operational and the unauthenticated authentication boundary returned HTTP
  401.
- Measured isolated-runner startup was 0.509 seconds, restart was 0.261 seconds,
  and drill recovery time was 0.05 minutes.
- The backup-age proxy was 59.887 minutes against the 15-minute target, so
  backup freshness **failed**.
- The restored core committed-write watermark was sequence 0 with no commit
  timestamp. True committed-write RPO remains **unmeasured**.
- The measured isolated-runner recovery duration is not a production RTO
  proof. The report explicitly records `productionRtoProven: false`.
- No PostgreSQL file-store snapshot was present in this backup set; that
  optional PostgreSQL restore path was not exercised.
- The drill used only remote list/read operations and did not modify live
  staging or perform cutover.

### Infrastructure blockers and acceptance decision

The connected Render staging service remains on the Free plan and uses
ephemeral local storage. No Render PostgreSQL instance is configured. The
service is still deployed from
`fix/phase1-measured-recovery-slo` at commit
`5c0e533ac1e250adbd501241a34ac886858d7654`; PR #8 has not been deployed.
The service does not set `BALABASE_FILE_CONTENT_STORAGE_PROVIDER`, so the
server defaults active file bytes to local storage. It also does not set
`BALABASE_BACKUP_INTERVAL_MS`, so the code's default backup interval is
24 hours. No paid storage, database, disk, or service was created or enabled.

**Gate 5 is not passed.** The remaining mandatory evidence is: persistent
active storage for the full platform, backup freshness within 15 minutes,
a non-zero platform-wide committed-write watermark and true measured RPO,
and a replacement-host recovery drill on durable storage proving RTO within
60 minutes. The independent security review also remains pending. Do not
treat the isolated GitHub runner's successful restore as proof of durable
host replacement or production recovery.
