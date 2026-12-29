# Gate 5 — committed-write watermark

## Purpose
A recovery-point measurement needs a monotonically increasing record of committed
application writes. The watermark must be changed in the same database transaction
as application data so rollback cannot leave a false commit record and a committed
write cannot omit its watermark update.

## Current implementation scope
A shared PostgreSQL commit ledger creates one watermark row per configured schema.
The core adapter and the PostgreSQL user, session, project, file-metadata,
file-quota, and migration-recovery-audit stores advance the same sequence for
successful write transactions. Each increment occurs on the same checked-out
PostgreSQL client and in the same transaction as the store changes, with a
transaction ID and database-generated timestamp. Rollback reverts both the
application changes and the watermark update.

## Explicit exclusions
This implementation does not yet cover remote object-store bytes or prove that
all runtime writes are routed through these PostgreSQL stores. It is not yet
evidence of provider-level durability or a measured platform-wide RPO.

## Required next work
1. Route every platform write store through a shared transactional commit ledger,
   or implement an atomic per-store ledger with a reliable global aggregation protocol.
2. Include file-object writes and deletes in the same recoverable commit protocol.
3. Capture watermark values in consistent backup manifests.
4. Restore and compare watermarks in isolated recovery drills.
5. Measure actual committed-write loss and wall-clock recovery time.

Do not activate PostgreSQL runtime or mark Gate 5 passed until every platform store,
file bytes, backups, restoration, provider durability, and measured RPO/RTO are
verified.


## Verification coverage

The disposable PostgreSQL integration suite exercises the ledger across core
database writes, user/session/project changes, file metadata, quota reservations,
quota commits/cancellations, and migration recovery audit appends. Dedicated
unit tests cover transaction ordering, rollback, missing watermark-row failure,
schema validation, and client release. These are implementation tests only;
they do not establish runtime routing, object-store durability, platform-wide
backup consistency, measured RPO, or measured RTO.

## File metadata backup consistency

The PostgreSQL file metadata/quota snapshot now executes all five table reads on one
checked-out client inside `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`.
The resulting snapshot labels this consistency mode explicitly. This establishes a
single PostgreSQL MVCC view for those five tables; it does not include remote file
object bytes and does not establish platform-wide atomicity across separate databases.

## CI routing for the stacked Stage 5 review

The Database Tests workflow now includes `fix/remote-only-file-content-storage` as an eligible pull-request base branch. This allows the quota-outcome PR stacked on that branch to receive the repository's normal database test job without retargeting it to `main` or broadening its diff. A pull-request event runs the test job only; the staging smoke/deployment checks remain restricted to push events. A successful workflow run is still required before this change is considered validated.

## PostgreSQL file-store backup watermark coverage

The PostgreSQL file metadata/quota snapshot now includes the shared `balabase_recovery_watermark` row in the same read-only REPEATABLE READ transaction as its file metadata, quota, reservation-outcome and outbox tables. The isolated schema restore checks that the initial target watermark is empty, restores the captured sequence/transaction/timestamp, and verifies the restored values before reporting success. This closes the specific gap where file-store data could be restored without its associated commit checkpoint.

This is not yet platform-wide RPO proof. The live server still needs to demonstrate that all production writes—including remote file-byte operations—use the same active transactional ledger, and a drill must compare a source-side watermark captured at recovery start with the restored watermark. The present change preserves the watermark in the PostgreSQL file-store snapshot; it does not by itself establish source-side loss or a production RPO.


## Expanded PostgreSQL snapshot coverage

The PostgreSQL snapshot service now includes core collection and record data plus
the migration-recovery audit table in the same read-only REPEATABLE READ transaction
as identity, project, file metadata, quota, outbox, and the committed-write watermark.
The isolated restore initializer creates the corresponding core and audit schemas
before restoring the captured rows. The focused contract test asserts all 16 table
reads use one checked-out client and one transaction.

This is implementation-level snapshot coverage, not proof that the live server's
SQLite-backed authentication, project, or migration-audit stores have been switched
to PostgreSQL. The runtime activation guard remains required until those actual
write paths are connected to the same PostgreSQL pool and the full backup composition
and isolated restore are verified end to end.


## Local file-object migration preflight

The file metadata/quota migration performs a read-only inventory of every local
object referenced by `stored_files` before PostgreSQL apply. It rejects missing
objects, unsafe internal filenames, symbolic links, size mismatches, duplicate
metadata IDs, and objects that change during hashing. The migration summary
records a deterministic SHA-256 manifest digest, object count, and total bytes.
This verifies the source object set; it does not upload objects to Tigris or
prove remote durability. Remote object copy and read-after-write verification
remain separate acceptance gates.
