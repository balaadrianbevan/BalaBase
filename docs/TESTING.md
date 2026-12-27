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

## Current verified baseline

On commit `f0375f3d77ddb5cf65835cf830d76c9d898f79a1`, GitHub Actions run #938 completed successfully. The repository inventory at that commit found 244 test files, no unregistered tests, no test scripts omitted from the full test chain, and no known accidental nested source/test paths.

Run history: https://github.com/balaadrianbevan/BalaBase/actions/runs/52105210575

## CI boundary

The GitHub Actions workflow runs `npm test` for pull requests targeting `main` and pushes to `main`. A green run means that command passed on the tested commit. It does not replace live deployment smoke tests, load tests, independent security review, or an isolated backup/restore drill.


## Latest PR-head verification — 2026-12-27

- Tested commit: `32793da21d4feadedbba684fd39ed9426c6ab96f` on `fix/phase1-normalize-nested-module-paths`.
- [Database Tests run #973](https://github.com/balaadrianbevan/BalaBase/actions/runs/52126308263): success; the complete `npm test` chain passed, the repository audit found 250 registered test files and no known nested-path patterns, and the live staging health contract passed.
- [CodeQL run #28](https://github.com/balaadrianbevan/BalaBase/actions/runs/52126308261): success.
- The deployment smoke script is being extended to verify that unauthenticated requests to `/api/auth/me`, `/api/projects`, and the project file-storage listing are rejected with HTTP 401. These probes send no cookies and create or modify no records.
- A passing unauthenticated-boundary check does not prove successful account registration/login, authorized data operations, deployed commit identity, durable restore, or independent security assurance.
