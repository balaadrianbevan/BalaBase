# Gate 5 — committed-write watermark

## Purpose
A recovery-point measurement needs a monotonically increasing record of committed
application writes. The watermark must be changed in the same database transaction
as application data so rollback cannot leave a false commit record and a committed
write cannot omit its watermark update.

## Current implementation scope
The PostgreSQL core storage adapter creates one watermark row per configured
schema. It advances the sequence once for each successful outer transaction
containing one or more adapter-managed writes. It stores the transaction ID and a
database-generated timestamp, updates on the same checked-out PostgreSQL client
before COMMIT, and rolls back with application writes.

## Explicit exclusions
This initial implementation does not cover users, sessions, projects, file
metadata, file quotas, migration recovery audit, or remote file objects. It is not
a platform-wide RPO metric and does not establish provider-level storage durability.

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
