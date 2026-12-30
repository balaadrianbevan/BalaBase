# Phase 2 real provider adapters

This change adds first-party host adapters; it does not provision cloud resources or prove a production configuration.

## PostgreSQL host pool

Install dependencies through the repository's normal `npm install` workflow. Configure:
- `BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE`: absolute path to `src/api/postgresql-host-pool.js` in the deployed artifact.
- `BALABASE_POSTGRES_RATE_LIMIT_URL`: the pooled PostgreSQL URL for runtime traffic.

The adapter uses node-postgres, TLS certificate validation, bounded pool size and a startup `SELECT 1`. Use a direct (non-pooled) URL for schema migrations only. Never print the URL. The host's secret manager must supply it.

## Cloudflare R2 immutable audit anchors

Configure these secrets in the Phase 2 staging secret manager:
- `BALABASE_R2_ACCOUNT_ID`
- `BALABASE_R2_BUCKET`
- `BALABASE_R2_ACCESS_KEY_ID`
- `BALABASE_R2_SECRET_ACCESS_KEY`

Set `BALABASE_SECURITY_AUDIT_ANCHOR_MODULE` to the absolute deployed path of `src/security/r2-immutable-audit-store.js`.

The adapter writes one JSON checkpoint per monotonically increasing audit sequence using S3 conditional `If-None-Match: *`; it never exposes delete or overwrite operations. It verifies reads and lists paginated objects to locate the newest checkpoint.

**Required account-side controls before acceptance:**
1. Create a dedicated private R2 bucket for staging, not production.
2. Configure and verify a bucket-lock retention rule before writing real audit data.
3. Issue a dedicated bucket-scoped token with only the access needed by this application. Keep administrative bucket-lock permissions outside the application's identity.
4. Confirm the lock prevents deletion during the configured retention window, including attempted deletion by the application token.
5. Test conditional-write races, read-after-write, pagination, provider outage behavior, retention expiry and recovery using a separate administrator identity.
6. Export/monitor R2 data-access logs and alert on denied writes, denied deletes, missing checkpoints and anchor lag.

The application adapter cannot itself prove the bucket lock or IAM boundary. The external audit provider must be administered separately from BalaBase. Never call the provider immutable until those controls are independently verified.

## Staging gate

Do not point the existing Phase 1 Render service at Phase 2 code. Configure the adapters only in a separate Phase 2 staging service after its exact branch and deployment target are confirmed. Keep email verification enforcement disabled until a real sender domain and delivery test exist. Never place connection strings or keys in source control or CI variables that are printed.

## Read-only R2 bucket-lock verification

Run `npm run test:r2-bucket-lock-verifier` for mocked verifier tests. To inspect the actual bucket's lock configuration, provide these deployment environment values through the secret manager:

- `BALABASE_R2_ACCOUNT_ID`
- `BALABASE_R2_BUCKET`
- `BALABASE_CLOUDFLARE_READ_TOKEN`: a Cloudflare API token restricted to read the R2 bucket lock configuration.

Run `npm run phase2:r2-lock-check` for an informational check, or add `-- --strict` to fail closed unless an enabled rule covers `security-audit/anchors/`. The verifier performs only the Cloudflare API GET request for bucket lock rules. It does not create buckets, alter rules, or write/delete objects. It accepts an enabled indefinite rule, a positive age-based retention rule, or a future date-based retention rule whose prefix is the audit prefix or a parent prefix. A successful read verifies the configured rule only; it does not independently prove deletion resistance, token separation, operational monitoring, or retention behavior under adversarial tests.

## Free local MFA key rotation support

The versioned keyring in `src/security/mfa-keyring.js` supports encryption with an active key ID, decryption with retained previous keys, and explicit record re-encryption to the active key. This enables a controlled rotation workflow without a paid key-management service.

Run `npm run test:mfa-keyring` or the full `npm test` suite. Keep old keys available until every stored MFA record has been rotated and recovery has been verified. Store key material only in the deployment's protected secret configuration; do not put keys in source control, logs, or test fixtures outside local tests. This code does not create a secret manager, back up keys, or prove production custody.
