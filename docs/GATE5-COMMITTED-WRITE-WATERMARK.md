# Gate 5 — committed-write watermark and RPO

## Purpose

A recovery-point measurement needs a monotonically increasing record of committed
application writes. The watermark must advance in the same database transaction
as application data so rollback cannot leave a false commit record and a committed
write cannot omit its watermark update.

## Current SQLite write coverage

The current implementation attaches a durable `balabase_recovery_watermark`
row to the following platform databases:

- Core database adapter and its transaction manager.
- User store.
- Session store, including expired-session cleanup.
- Project store, including project-owner and membership mutations.
- File metadata store.
- File quota store, including reservations, commits, cancellations, expiry
  cleanup, quota changes, releases, and reconciliation.
- Migration-recovery audit store.

When migration services are enabled, migration-history records, recovery events,
assessment claims/releases, execution claims, completion receipts, and shard
database writes are also included as registered backup targets. Each target
keeps its own sequence; these independent sequences are not represented as one
global counter.

The shared SQLite write helper commits application data and the watermark in one
`BEGIN IMMEDIATE` transaction. Existing multi-statement store transactions advance
the watermark immediately before commit. A watermark failure rolls back the
application transaction. Read-only quota queries no longer create usage rows.

## Platform-wide committed-write RPO measurement

The backup suite now requires a valid watermark in every registered platform
backup target before publishing a measured backup set. It captures each target's
backup watermark and its own snapshot timestamp, then reads the live source
watermarks twice. If the source changes during the read window, the measurement
fails closed rather than presenting an unstable result.

For each database target:

- `lostCommittedWrites = liveSequence - backupSequence`.
- If no sequence gap exists, that target's committed-write RPO is zero.
- Otherwise, the time gap is calculated from the latest committed write present
  in the backup to the latest live committed write. If the backup sequence is
  zero, the database snapshot timestamp is the baseline.
- The platform RPO is the maximum per-target time gap.
- The RPO objective is met only when every registered target is measured and the
  maximum gap is no greater than 15 minutes.

The status is available through the backup-suite status returned by the service
health endpoint and is also included in the backup-set manifest. The aggregate
reports the sum of per-store sequence gaps only as a diagnostic; it is not a
count of unique cross-database transactions.

## Consistency limitations

The measurement explicitly reports
`per_database_snapshots_no_global_atomic_transaction`. The six physical platform databases
and optional migration databases use independent SQLite transactions and backup
snapshots. This implementation does not create a single cross-database atomic
snapshot or a global transaction sequence. The per-target RPO calculation is
real committed-write evidence for each database and a worst-case aggregate, but
it does not prove cross-database transactional consistency during a backup.

File bytes are still stored separately from file metadata and quota records.
The verified paired file snapshot is required for restoration, but object bytes
are not updated in the same SQLite transaction as metadata. A separate
PostgreSQL file-storage snapshot also needs its own watermark inclusion and
restore comparison before it can be included in this same RPO aggregate.

## Remaining Gate 5 work

1. Obtain a full repository CI run against the exact current PR head and fix all
   failures. GitHub Actions has not yet produced a run for the current head.
2. Verify that every active backup target, including optional migration and shard
   databases, has a watermark and appears in the measured target list.
3. Include and compare the PostgreSQL file-storage commit ledger in its snapshot
   and restore path whenever that provider is enabled.
4. Demonstrate consistent restoration of all databases, metadata, quota, and file
   bytes in an isolated replacement environment.
5. Run the replacement-host drill and measure actual RTO against the 60-minute
   objective.

Do not mark Gate 5 passed until the required CI, durable storage, backup freshness,
verified restore, committed-write RPO, and replacement-host RTO evidence all pass.

## Local verification completed

Targeted local tests against source files fetched from the PR branch passed for:

- Platform committed-write RPO calculation, missing/invalid watermarks, sequence
  regression, dynamically registered migration/shard targets, zero-sequence
  backups, and the 15-minute threshold.
- SQLite file-quota writes, read-only behavior, rollback when watermark recording
  fails, and watermark persistence after reopening.
- SQLite file metadata upload/delete, read-only behavior, and watermark persistence
  after reopening.

These targeted runs are not a substitute for the full repository test suite or
GitHub Actions CI. The new user/session/project/audit and migration-store
integration tests still require execution in the repository test environment.

## CI routing for the stacked Stage 5 review

The Database Tests workflow includes
`fix/remote-only-file-content-storage` as an eligible pull-request base branch.
The quota-outcome PR is stacked on that branch so its normal database test job can
run without retargeting it to `main` or broadening the implementation diff. A
pull-request event runs the test job only; staging smoke/deployment checks remain
restricted to push events.

## Reservation rollback CI finding

The earlier pull-request Database Tests run failed in the PostgreSQL file-storage
integration test during `rollbackUpload()`. The owner lookup returns its first
row, so the advisory-lock argument must use `owner.owner_id`, not
`owner.rows[0].owner_id`. The correction is isolated in commit
`a569700697ba3177c687748bb68318de47a57dc4`. That earlier failing run remains a
failure; a new CI run against the corrected current head is required before
acceptance.
