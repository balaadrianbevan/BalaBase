# Phase 2 immutable audit retention and access controls

**Status: local policy and adapter tests added; live R2 controls remain pending.**

## Application-side guarantees under test

- Audit checkpoints are written using conditional create-only object writes.
- A conflicting checkpoint at an existing sequence is rejected.
- The adapter exposes read, list and create operations; it exposes no object-delete or overwrite API.
- Read-after-write verification confirms the persisted checkpoint.
- The bucket-lock verifier performs a read-only check of the configured retention rule.
- `src/security/r2-audit-access-policy.js` validates a least-privilege policy contract for one named writer principal, one bucket, and the `security-audit/anchors/` object prefix.
- The access-policy tests reject delete, ACL, wildcard, broad resource and extra statement permissions.

## Important provider boundary

The policy validator is a local contract test, not proof that Cloudflare has applied an equivalent credential policy. The AWS-style policy fixture must be translated into the actual Cloudflare R2 API-token and bucket credential scopes supported by the account. The live token must not be shared with the application if a narrower S3 credential can be used.

## Required live checks

- Dedicated private bucket and verified bucket identity.
- Enabled retention rule covering `security-audit/anchors/`.
- Application credential restricted to the required bucket and operations.
- Separate administrative identity for retention changes.
- Demonstrated denial of object deletion and overwrite using the actual application credential.
- Monitoring and alerting for failed anchoring, missing anchors, retention drift and access denial.
- Backup and recovery test for the anchor store.

No bucket, credential or retention setting is created or modified by these tests. A passing mock test is not live immutability evidence.
