# Phase 2 authenticated staging E2E runbook

**Status: harness and contract tests added; live run not performed.**

The script `scripts/authenticated-staging-e2e.js` checks the exact deployed commit before using the test identity. It verifies login, current-user identity, project creation/listing, database collection and record creation/listing, file upload/list/download, logout and session invalidation. It attempts cleanup in a `finally` block and fails if cleanup is incomplete.

## Required environment

Set these only in the approved staging runner's protected environment:

- `BALABASE_E2E_BASE_URL`: HTTPS staging origin.
- `BALABASE_E2E_EMAIL`: dedicated staging test identity.
- `BALABASE_E2E_PASSWORD`: that test identity's credential.
- `BALABASE_E2E_ORIGIN`: exact allowed browser origin.
- `BALABASE_EXPECTED_COMMIT`: full 40-character commit SHA actually deployed.

The account must already exist, be active and have completed required email verification. The script intentionally does not create accounts or bypass verification.

## Run

```sh
node scripts/authenticated-staging-e2e.js
```

Use a dedicated staging environment and disposable test identity only. The script creates temporary project/database/file resources and attempts to delete them. If cleanup fails, inspect staging and remove remaining test resources through the approved administrative process.

## Acceptance evidence

Record the exact commit SHA, staging deployment identifier, run timestamp, complete redacted output, every passed assertion, cleanup result and any failure. Do not include credentials, cookies, session tokens or secret environment values in evidence.

A successful local contract test only checks the harness's safeguards. The staging gate remains pending until this script succeeds against the exact deployed Phase 2 candidate.
