# Phase 1 recovery SLO evidence

The isolated Tigris drill reports two elapsed-time measurements:

- **Backup-age proxy:** drill start minus the backup-set manifest creation time.
- **Restore-to-health duration:** drill start until the isolated restored service first returns healthy.

The initial acceptance targets are 15 minutes for backup freshness and 60 minutes for isolated recovery-to-health.

## Measurement boundaries

Backup age is not data-loss RPO. True RPO requires an independently durable committed-write watermark and comparison with the newest restored committed write. The isolated drill explicitly reports `trueCommittedWriteRpoMeasured: false`.

An isolated GitHub runner's restore-to-health duration is not production RTO. Production RTO includes durable-host recovery, infrastructure readiness, database and object restoration, application startup, and authenticated read/write verification.

Neither proxy can satisfy production acceptance by itself.

## Stage 5 status — 28 December 2026

Candidate commit: `51c5fe3013543c7fe462abcba32ae4eeb0ccea88`.

| Gate | Latest evidence | Status |
|---|---|---|
| CI/database tests | Candidate run 52355410284 reached the test stage but failed two Phase 1 audit-fixture tests; prior commit run 52352914323 passed. | Fix and rerun required |
| CodeQL | Candidate pull-request analysis run 52355410360 completed successfully. | Passed for this commit |
| Exact-commit staging | Render service remains configured for `fix/phase1-normalize-nested-module-paths`; latest live deployment is `f143708689ed6c406e07efcba8250ef978ab698f`. | Blocked |
| Authenticated staging E2E | Trusted harness pins the candidate SHA and checks it before credentials or mutations. Exact candidate is not deployed. | Blocked |
| Durable recovery / measured RPO-RTO | Isolated Tigris restore drill run 52355401682 succeeded. It does not prove host-replacement recovery, true committed-write RPO, or production RTO. | Not accepted |
| Independent security review | No qualified independent review tied to the final candidate commit is recorded. | Pending |

## Infrastructure constraints

The Render workspace currently has no PostgreSQL instances. The staging web service is on the Free plan, one instance, and has no persistent disk. Its local filesystem cannot be accepted as durable active storage across host replacement. No paid resources are authorized or required for this work.

PostgreSQL runtime activation remains fail-closed until core data, users, sessions, projects, migration audit, file metadata, file contents, backup/restore and recovery orchestration are switched and verified as one consistent system.

## Required acceptance evidence

1. CI and CodeQL pass on the same exact candidate commit.
2. Staging deploy reports that exact commit SHA.
3. Authenticated staging journey passes against that deployment and cleans up its temporary resources.
4. Active database and file-object stores survive host replacement.
5. A recovery drill restores all required stores and files, then proves authenticated read/write.
6. True committed-write RPO is at most 15 minutes and full production RTO is at most 60 minutes in repeated drills.
7. A qualified independent reviewer completes and documents a review of the final candidate commit.

Do not infer any of these results from code presence, an isolated backup download, or a simulated review.
