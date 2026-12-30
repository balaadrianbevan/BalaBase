# Phase 2 — free/local seven-gate verification

This package collects the no-cost checks that can run in BalaBase's repository CI or a local Node.js environment. It deliberately separates code-level evidence from real provider and independent-review evidence.

## Run

```sh
npm run phase2:free-verify
```

The command runs the following local suites together:

| Acceptance gate | Free/local evidence included | Still required for external acceptance |
|---|---|---|
| 1. Email delivery | Provider-loader contract and test-adapter checks | Verified sender domain, real delivery to controlled test inboxes, bounce/failure handling |
| 2. MFA key custody | TOTP crypto, encrypted store, keyring rotation and previous-key recovery tests | Protected deployment secret custody, backup access controls, replacement-host key recovery |
| 3. PostgreSQL | Pool validation tests; multi-instance shared limiter integration test | Provisioned host database, live TLS connection and load/failure evidence across deployed instances |
| 4. Immutable audit | Conditional-write adapter, pagination and bucket-lock verifier tests | Actual R2 lock configuration, separated administrator/application identities, delete/overwrite denial, monitoring and recovery |
| 5. Backup/recovery | Multi-store authentication snapshot/restore integration test | Independent replacement-host exercise, measured RPO/RTO and durable off-host backup evidence |
| 6. Authenticated staging E2E | Deployment smoke-check and exact-commit validation tests | Run authenticated E2E against a real Phase 2 staging deployment and exact deployed commit |
| 7. Independent review | Review scope, finding format and sign-off template | Qualified independent reviewer must inspect and sign the exact final commit |

## Optional PostgreSQL integration

The PostgreSQL integration test is skipped unless both settings are supplied:

- `BALABASE_RUN_POSTGRES_INTEGRATION=true`
- `BALABASE_TEST_POSTGRES_URL`

Use only a dedicated disposable test database. The integration test creates and drops its own test table. Never point it at production data.

## Safety and evidence rules

- No paid resource is provisioned by this command.
- Provider tests use local mocks unless an explicitly configured integration environment is supplied.
- The R2 lock check is read-only; it does not create buckets or alter retention rules.
- The staging E2E script is not invoked by this local suite because it creates temporary resources on the target service.
- The independent-review document remains a preparation template until an independent qualified reviewer completes it.
- A passing local suite does not mean all seven acceptance gates have passed.

The full seven-gate production status must remain **PENDING** until each external requirement above has reproducible evidence.
