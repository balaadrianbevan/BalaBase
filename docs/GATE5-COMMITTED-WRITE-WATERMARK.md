# Gate 5 — committed-write RPO, file durability, and replacement-host recovery

## Purpose

Gate 5 is an evidence gate, not a code-presence gate. It is complete only when
committed writes can be measured against verified backups, file data and its
metadata/quota state can be recovered together, and a real replacement-host
restore meets the 60-minute RTO objective.

## SQLite committed-write history

The SQLite implementation maintains:

- `balabase_recovery_watermark`: the latest sequence and transaction record.
- `balabase_recovery_write_history_state`: the first sequence for which event
  history is known to be complete.
- `balabase_recovery_write_events`: an ordered event row for each committed
  application write.

The watermark update and event insertion occur inside the caller's application
transaction. A rollback therefore rolls back the application mutation, sequence
advance, and event row together. History is retained; it is not pruned while a
backup might still need it. For a legacy database, the history baseline begins
at its current sequence; earlier events are not invented.

The backup manifest captures each database's sequence and history baseline.
The live reader verifies that all event sequences after that backup sequence are
contiguous, then identifies the first unbacked event. Missing or incomplete
history causes a conservative backup-age bound rather than an exact-RPO claim.

**Timestamp limitation:** SQLite records the event timestamp before the SQL
transaction's physical COMMIT completes. The event sequence identifies the first
unbacked write, but the timestamp is a conservative record-time upper bound on
the elapsed time since that write committed. It is not an exact physical
commit-time measurement. When unbacked writes exist, the API must keep
`trueCommittedWriteRpoMeasured` false and label the result as a conservative
upper bound. A 15-minute objective can be shown as proven met only when the
conservative upper bound itself is at or below 15 minutes.

## PostgreSQL committed-write history

The PostgreSQL ledger now has a durable ordered event table and history baseline.
The watermark and event insert are performed by the same PostgreSQL transaction
as the data mutation. The PostgreSQL file-storage backup service includes the
watermark, history baseline, and event rows in its snapshot and isolated restore.

However, the production server composition must still be verified to ensure this
PostgreSQL snapshot service is actually enabled whenever PostgreSQL file metadata
or quota storage is authoritative. A snapshot helper or unit test alone is not
proof that production backup scheduling includes that data. PostgreSQL event
timestamps are also recorded inside the transaction before COMMIT and therefore
must not be represented as exact physical commit timestamps.

## File bytes, metadata, quota, and deletion

For the SQLite file-storage path:

1. The remote file object is uploaded and read back; its bytes, size, and
   SHA-256 are checked before file metadata can be finalized.
2. The SQLite transaction commits file metadata, quota usage, the upload
   operation record, and the committed-write event together.
3. If finalization fails, the code durably queues orphan cleanup where possible.
   If neither queueing nor direct deletion can be confirmed, the operation fails
   visibly and requires reconciliation; it must not report successful cleanup.
4. Deletion commits metadata removal, quota release, cleanup intent/outbox, and
   the committed-write event together. A worker deletes the remote object and
   marks the outbox operation complete. This is an atomic logical delete with
   durable eventual physical deletion, not a distributed transaction spanning
   SQLite and object storage.

The paired remote backup process separately verifies file snapshot manifests and
each file object's size and SHA-256 against the metadata backup. A real restore
must still prove that the restored metadata, quota accounting, and file bytes
agree after restart on a replacement host.

## Backup consistency and RPO limits

The platform uses sequential per-database snapshots, not one global atomic
transaction. The aggregate is a worst-case per-target bound; the sum of
per-store sequence gaps is diagnostic and is not a count of unique
cross-database transactions.

A backup set must include every active authoritative database and file-content
snapshot. Shadow or unused SQLite databases must not be counted as proof for
authoritative PostgreSQL stores. If any target is missing, unstable, or has
incomplete event history, the RPO measurement must fail closed or report a
conservative bound.

## Replacement-host RTO

A local test, an isolated restore inside the existing host, a successful backup,
or an ordinary service restart does not prove replacement-host RTO.

The required evidence is a timed restore onto a genuinely new, isolated host or
service environment, using only the verified remote backup and documented
configuration. The timer must include host readiness, data restore, file-byte
recovery, service startup, health checks, and an authenticated end-to-end
read/write check. The measured duration must be at most 60 minutes. The test
must record the source backup-set ID, deployed commit, start/end timestamps,
restored target counts, file integrity results, and health-check result.

No production replacement-host RTO is currently claimed.

## Current acceptance blockers

1. Obtain a successful full repository CI run for the exact current PR head and
   fix every failure.
2. Prove that every authoritative production database is in the backup set.
   In particular, wire the PostgreSQL file-storage snapshot into server
   composition when PostgreSQL file metadata/quota stores are enabled.
3. Prove backup freshness and remote durability for all authoritative stores,
   including file bytes.
4. Run an isolated full restore and verify database rows, metadata, quota
   accounting, operation outboxes, and file bytes together.
5. Run the timed replacement-host drill and demonstrate RTO at or below 60
   minutes.
6. Keep merge/deployment acceptance blocked until the exact candidate passes
   CI and the operational evidence is independently reproducible.

## Evidence handling

A PR being mergeable is not the same as a passing test suite. A workflow run
against an earlier SHA is not evidence for the current head. A code path or test
fixture is not production evidence. Gate 5 remains open until all acceptance
items above are demonstrated with exact commit and backup-set references.
