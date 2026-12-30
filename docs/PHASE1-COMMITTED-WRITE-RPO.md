# Committed-write RPO measurement

BalaBase's core SQLite adapter maintains `balabase_recovery_watermark` inside the same SQLite transaction as each committed write transaction.

The sequence only advances immediately before the application transaction commits. If the application transaction rolls back, the watermark increment rolls back with it. Each verified SQLite backup records the watermark found inside that exact snapshot; restore verification exposes the restored watermark.

## Measuring RPO

Capture the source watermark at the failure boundary, restore an isolated backup, and read the watermark from the restored database. Compare the two using `measureCommittedWriteRpo`:

- `lostCommittedWrites` is the difference in committed transaction sequence numbers.
- `rpoMinutes` is the difference between the latest committed timestamps when both are available.
- If writes are missing but either timestamp is unavailable, the function reports the write count but does not claim a time-based RPO measurement.
- Matching sequence numbers report zero lost committed writes.

This instrumentation does not itself prove a 15-minute production RPO. Acceptance still requires a repeatable failure-boundary capture, isolated restore, exact watermark comparison, and evidence tied to the deployed commit. Production RTO remains a separate host-replacement measurement.
