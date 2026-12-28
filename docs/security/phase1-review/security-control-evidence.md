# Phase 1 security-control evidence checklist

Use this checklist as an index, not as proof that a control is effective.

| Control area | Evidence to inspect | Reviewer action |
|---|---|---|
| Password storage | User-store implementation and auth tests | Verify password hashing parameters, validation, timing, and credential exposure |
| Session security | Session store, session manager, security context | Verify only hashes persist; test expiry, revocation, replay, and logout |
| Project authorization | Project store, authorization service, route handlers | Test owner/editor/viewer boundaries and cross-project denial |
| Origin and cookies | Auth routes and server configuration | Verify production origin checks, Secure/HttpOnly/SameSite behavior, CSRF assumptions |
| SQL safety | PostgreSQL and SQLite adapters | Verify parameterization and identifier allowlists |
| File authorization | File routes and storage adapters | Verify owner/project scoping on every read/write/delete |
| Quota integrity | Quota stores and upload lifecycle | Test concurrency, reservation expiry, rollback, and reconciliation |
| Backup integrity | Backup verifier, manifest, checksums | Verify complete set membership and rejection of tampering/incomplete sets |
| Restore safety | Restore scripts and isolated drill | Verify isolation, no source overwrite, and post-restore auth/read/write |
| Secrets | CI and deployment configuration | Verify least privilege, no secret logging, rotation, and restricted workflow access |
| Dependencies | lockfile and dependency audit | Review direct/transitive risks and update policy |
| Operations | deployment, health, shutdown, logs | Verify exact-commit deployment, graceful shutdown, alerting, and incident evidence |

## Existing automated evidence at packet baseline

- Database workflow: passed for candidate SHA `9befe08cd7c7fed3515118eed5dce4c0e6cfaff0`.
- CodeQL: passed for candidate SHA `9befe08cd7c7fed3515118eed5dce4c0e6cfaff0`.
- Isolated Tigris restore drill: passed for candidate SHA `9befe08cd7c7fed3515118eed5dce4c0e6cfaff0`.
- Authenticated staging E2E: did not pass; the deployed staging commit did not match the candidate SHA.

Automated checks do not replace manual review or prove production durability.