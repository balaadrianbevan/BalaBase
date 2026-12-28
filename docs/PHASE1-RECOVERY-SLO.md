# Phase 1 recovery SLO evidence

The isolated Tigris drill reports two elapsed-time measurements:

- **Backup-age proxy:** drill start minus the backup-set manifest creation time.
- **Restore-to-health duration:** drill start until the isolated restored service first returns healthy.

The initial acceptance targets are 15 minutes for backup freshness and 60 minutes for isolated recovery-to-health.

## Important measurement boundaries

Backup age is not the same as data-loss RPO. A true RPO measurement requires a durable, independently recorded committed-write watermark and comparison with the newest restored committed write. This drill currently reports `trueCommittedWriteRpoMeasured: false`.

Likewise, an isolated GitHub runner's restore-to-health duration is not a production RTO. Production RTO requires recovery on the actual durable hosting target, including infrastructure provisioning, database and file restoration, application startup, and an authenticated read/write verification.

The drill must never claim production acceptance solely because the two elapsed-time proxies are under their targets. A final passing gate requires durable storage across host replacement, a true committed-write watermark, repeated recovery drills, and evidence tied to the tested commit.
