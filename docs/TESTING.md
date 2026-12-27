# BalaBase Testing and CI

## Complete test command

Run from the repository root with Node.js 22.13.0 or newer:

```sh
npm test
```

The command runs the registered authentication, API, database, storage, transaction, file, backup, restore, sharding, migration, authorization, and recovery suites. The file-storage backup suite also tests verified content restoration into an isolated directory, rejection of overlapping/existing destinations, and tamper detection. It then runs the Phase 1 repository-audit tests and the repository audit itself.

## Repository audit

```sh
npm run test:phase1:repository-audit
npm run audit:phase1
```

The audit checks that:
- Every discovered `.test.js` file under `src/`, `test/`, and `scripts/` is referenced by an npm script.
- Known accidental repeated `src/` and `test/` path patterns are absent.
- The package engine requires Node.js 22.13.0 or newer.
- The full `npm test` command invokes the audit.

## Deployment smoke checks

The deployment smoke checker verifies:
- `GET /health` returns HTTP 200 and reports BalaBase as operational.
- The deployed `deployment.commitSha` is a valid 40-character SHA matching `BALABASE_EXPECTED_COMMIT`.
- Authentication, projects, and project file-storage routes reject requests without a session using HTTP 401.
- Requests omit cookies and credentials, follow no redirects, and do not create test accounts or modify records.

The checker waits for a rolling deployment to expose the expected SHA. Configure `BALABASE_DEPLOYMENT_WAIT_ATTEMPTS` (default 60) and `BALABASE_DEPLOYMENT_WAIT_INTERVAL_MS` (default 10000) to set the bounded wait. A timeout is a failed verification, not permission to accept the previous deployment.

## CI boundary

GitHub Actions runs `npm test` for pull requests targeting `main` and pushes to `main`. A green test command means the registered automated suites passed on the tested revision. It does not replace live authenticated workflow tests, load tests, independent security review, or an isolated backup/restore drill on durable storage.

## Latest candidate verification — 2026-12-27

- Candidate commit: `17d83daa010ed51ad3abca4a9b192e733538338f`.
- [Database Tests #975](https://github.com/balaadrianbevan/BalaBase/actions/runs/52133317184): complete `npm test` passed; the later live staging identity step failed because the health response did not yet contain a valid deployed SHA.
- Repository audit: 250 test files registered; no known nested-path patterns.
- [CodeQL #30](https://github.com/balaadrianbevan/BalaBase/actions/runs/52133317196): passed.
- The bounded deployment wait is being added so the live smoke check can distinguish a still-running deployment from a completed deployment that is missing or mismatching its identity.
