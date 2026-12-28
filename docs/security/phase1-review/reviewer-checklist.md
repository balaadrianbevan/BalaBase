# Independent reviewer checklist

## Identity and scope

- [ ] Reviewer is independent of the implementation and is qualified for application/backend security review.
- [ ] Report names reviewer, qualifications, date, repository, and exact commit SHA.
- [ ] Scope and exclusions are explicit.
- [ ] Review is against a fixed commit, not a moving branch.

## Authentication and sessions

- [ ] Password hashing and credential handling reviewed.
- [ ] Session creation, expiry, revocation, replay, and logout tested.
- [ ] Cookie flags, origin validation, and CSRF assumptions reviewed.
- [ ] No client-supplied identity or role is trusted.

## Authorization and APIs

- [ ] Owner/editor/viewer project permissions tested.
- [ ] Cross-project and unauthenticated access denied.
- [ ] Every API route reviewed for authorization consistency.
- [ ] Input validation, payload bounds, and error handling reviewed.

## Persistence and files

- [ ] SQL parameterization and schema identifier validation reviewed.
- [ ] Database connection lifecycle and transaction rollback reviewed.
- [ ] File metadata/content consistency tested under failure.
- [ ] Quota concurrency and reservation cleanup tested.
- [ ] File object access and deletion authorization tested.

## Backup, migration, and recovery

- [ ] Backup completeness, checksums, and manifests verified.
- [ ] Restore isolation and source preservation verified.
- [ ] Cross-store consistency limitations documented.
- [ ] Independent committed-write watermark verified.
- [ ] True RPO and full RTO independently measured, or explicitly marked not accepted.

## CI, deployment, and operations

- [ ] CI and CodeQL results tied to the reviewed SHA.
- [ ] Staging deployment runs the same SHA.
- [ ] Authenticated staging journey passes against that deployment.
- [ ] Secrets and workflow permissions reviewed.
- [ ] Logs, alerts, health checks, shutdown, and incident recovery reviewed.

## Findings and closure

- [ ] Every finding has severity, impact, affected component, and reproduction steps.
- [ ] Remediation commits are identified.
- [ ] Reviewer retests fixes on the final SHA.
- [ ] Residual risks and acceptance recommendation are explicit.
- [ ] Report is retained as review evidence.

**Acceptance rule:** this checklist is not complete merely because boxes are checked by the implementation team. The independent reviewer must substantiate the results.