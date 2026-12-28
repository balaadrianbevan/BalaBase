# Stage 5 completion checklist

Stage 5 is accepted only when every gate below is evidenced against one exact candidate commit.

## Gate 1 — CI and database correctness
- [ ] Full repository test suite passes.
- [ ] Real PostgreSQL integration suites pass.
- [ ] Phase 1 repository audit passes with every test registered.
- [ ] No required job is skipped or unrelated to the candidate SHA.

## Gate 2 — Code security
- [ ] CodeQL completes successfully for the exact candidate commit.
- [ ] Findings are triaged and any required fixes are verified.

## Gate 3 — Exact staging deployment
- [ ] Staging deploy runs the exact candidate commit SHA.
- [ ] Health response reports the same full SHA.
- [ ] The service uses only approved, durable, free-tier infrastructure during this stage.

## Gate 4 — Authenticated staging journey
- [ ] Registration/login and current-user identity pass.
- [ ] Project create/list/delete pass.
- [ ] Collection and record create/list pass.
- [ ] File upload/list/download returns identical bytes.
- [ ] Logout revokes the session and all temporary resources are cleaned up.

## Gate 5 — Durable recovery
- [ ] All seven platform database targets and file objects are durable.
- [ ] Backup manifest, checksums and independent committed-write checkpoints are verified.
- [ ] Restore to a replacement host completes.
- [ ] Authenticated read/write verification succeeds after restore.
- [ ] True RPO is <= 15 minutes and full RTO is <= 60 minutes in repeated drills.

## Gate 6 — Independent security review
- [ ] A qualified reviewer who did not implement the candidate reviews the exact final SHA.
- [ ] Scope, findings, severity, remediation and retest evidence are recorded.
- [ ] Review is not represented as complete until the reviewer has actually performed it.

## Current blockers

The latest CodeQL candidate run passed, but database CI needs its Phase 1 audit fixtures corrected and rerun. Render staging is still on the older branch and the workspace has no PostgreSQL instance. The isolated Tigris drill is useful evidence but is not a replacement-host recovery test. The independent review remains external and pending.

No paid infrastructure, production cutover, PR merge or reviewer approval is implied by this checklist.
