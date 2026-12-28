# Phase 1 recovery SLO evidence

The isolated Tigris drill reports two elapsed-time measurements:

- **Backup-age proxy:** drill start minus the backup-set manifest creation time.
- **Restore-to-health duration:** drill start until the isolated restored service first returns healthy.

The initial acceptance targets are 15 minutes for backup freshness and 60 minutes for isolated recovery-to-health.

## Important measurement boundaries

Backup age is not the same as data-loss RPO. A true RPO measurement requires a durable, independently recorded committed-write watermark and comparison with the newest restored committed write. This drill currently reports `trueCommittedWriteRpoMeasured: false`.

Likewise, an isolated GitHub runner's restore-to-health duration is not a production RTO. Production RTO requires recovery on the actual durable hosting target, including infrastructure provisioning, database and file restoration, application startup, and an authenticated read/write verification.

The drill must never claim production acceptance solely because the two elapsed-time proxies are under their targets. A final passing gate requires durable storage across host replacement, a true committed-write watermark, repeated recovery drills, and evidence tied to the tested commit.


## Stage 5 acceptance status snapshot — 28 December 2026

| Gate | Current evidence | Acceptance status |
|---|---|---|
| CI and database tests | PostgreSQL 16 integration and database suite passed on commit `9eca16043b63a47b3b81573fcef94d6d94d6d093`; the newer candidate run must also finish green. | In progress |
| CodeQL | Candidate branch was missing from CodeQL push filters. The workflow and repository audit now require candidate coverage. | Pending a successful candidate analysis |
| Exact-commit staging | Render staging is on `f143708689ed6c406e07efcba8250ef978ab698f`, not the Stage 5 candidate. | Blocked |
| Authenticated staging E2E | Trusted E2E now evaluates the candidate after database CI and checks the deployed SHA before credentials or writes. | Pending exact-commit deployment |
| Durable recovery and measured RPO/RTO | Isolated Tigris restore drill is not a host-replacement recovery. Backup-age is only a proxy; true committed-write RPO is not measured, and production RTO is not measured. | Not accepted |
| Independent security review | No qualified independent review tied to the final candidate commit is recorded. | Pending |

The staging E2E workflow is intentionally safe on a mismatched deployment: it must stop at the exact-commit health check before sending the test credentials or creating temporary resources. The candidate cannot pass staging acceptance until the staging service actually runs that candidate SHA.

No production provider switch is permitted while any platform store or recovery dependency remains local/ephemeral. No paid service or resource is to be created as part of this work.


## Stage 5 candidate authenticated E2E

The candidate push workflow now runs the authenticated E2E job only after the database-test job succeeds. It checks out the trusted default-branch harness, not the candidate's test script, and pins the expected deployment to the exact pushed commit SHA. The harness performs the health/commit check before using E2E credentials or creating resources. A mismatched deployment therefore fails safely without sending credentials or mutating staging.
