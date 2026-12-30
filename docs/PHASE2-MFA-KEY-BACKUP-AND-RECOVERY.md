# Phase 2 MFA key backup, rotation and recovery

**Status: local implementation and tests added; production key custody remains pending.**

## Key hierarchy

- The application MFA encryption key encrypts TOTP secrets at rest.
- The keyring identifies the active encryption key and retains previous keys while records still depend on them.
- The backup encryption key is separate from every application MFA key. It encrypts the exported keyring backup.
- The backup encryption key must never be stored beside the encrypted backup or inside the backup itself.

## Implemented code

- `src/security/mfa-keyring.js`: versioned key IDs, decryption with retained keys, and explicit re-encryption under the active key.
- `src/security/mfa-keyring-backup.js`: authenticated AES-256-GCM backup and restore using a separate 32-byte backup key.
- `src/security/mfa-keyring-backup.test.js`: encrypted backup confidentiality, replacement-host restore, key rotation, retired-key behavior, wrong-key rejection and tamper rejection.

## Safe rotation sequence

1. Take and verify an encrypted keyring backup before changing active key selection.
2. Keep the previous application key available during the migration window.
3. Set the new key as active while retaining the previous key for decryption.
4. Re-encrypt every stored MFA secret and verify each updated record can be decrypted by the new key.
5. Back up the updated keyring and verify restore in an isolated test environment.
6. Only after inventory proves no stored records reference the previous key may it be retired.
7. If any old record cannot be decrypted or a backup cannot be authenticated, stop and restore the previous keyring. Never discard the only working key.

## Required production evidence still pending

- Protected secret-manager custody and restricted access to the separate backup key.
- Off-host encrypted backup storage and recovery access controls.
- Successful restore on a separately provisioned replacement host.
- Inventory proving all MFA records have moved to the active key before retirement.
- Documented recovery operator, approval and periodic restore test.

The repository tests use generated test keys only. They do not create or store production secrets.
