# Phase 2 Infrastructure Preflight

This preparation utility checks whether the Phase 2 provider settings are present and structurally valid. It does not connect to providers, print credentials, provision resources, or declare production readiness.

## Run the report

```sh
npm run phase2:preflight
```

Use strict mode in a deployment gate after all four providers have been configured:

```sh
npm run phase2:preflight -- --strict
```

The report deliberately distinguishes:
- `pending`: required setting has not been supplied.
- `invalid`: a supplied setting is malformed or incomplete.
- `configured-not-verified`: all expected settings have acceptable shapes, but provider operations remain untested.

## Required settings

| Component | Settings checked | What remains to prove |
|---|---|---|
| Email delivery | `BALABASE_EMAIL_DELIVERY_MODULE` | Real delivery, verification links, bounce/abuse handling and provider outage behavior. A verified sending domain is still required. |
| Shared PostgreSQL rate limiter | `BALABASE_POSTGRES_RATE_LIMIT_POOL_MODULE`, `BALABASE_POSTGRES_RATE_LIMIT_URL` | Successful connection, schema initialization, shared limits across at least two app instances, fail-closed behavior and graceful shutdown. |
| MFA encryption | `BALABASE_MFA_ENCRYPTION_KEY` | Secret-manager custody, backup, rotation, replacement-host recovery and successful decrypt of previously stored MFA records. |
| Immutable audit anchor | `BALABASE_SECURITY_AUDIT_ANCHOR_MODULE` | Independently controlled create-only storage, enforced retention, read-after-write, rollback detection, monitoring, backup/recovery and scheduled operation. |

The optional `BALABASE_SECURITY_AUDIT_ANCHOR_INTERVAL_MS` must be between 60,000 and 86,400,000 milliseconds.

## Security constraints

- Never put a database URL, MFA key, provider token or other credential in source control, command-line arguments, CI output or this report.
- Generate and store the MFA key directly in the deployment secret manager; do not generate it during application startup or reuse it between environments.
- Keep PostgreSQL credentials and audit-provider credentials separately scoped. The audit retention policy must not be removable by the BalaBase application identity.
- Do not enable verified-email enforcement until real email delivery has been tested.
- Do not treat a passing preflight as evidence of provider connectivity or production acceptance.

## Current staging preparation

No database, provider, domain, secret or deployment is created by this utility. Run it against the intended Phase 2 staging environment only after the settings are supplied through the host's protected environment configuration.
