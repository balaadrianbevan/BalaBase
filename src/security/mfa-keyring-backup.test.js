import assert from "node:assert/strict";
import test from "node:test";
import {
  createEncryptedMfaKeyringBackup,
  restoreEncryptedMfaKeyringBackup
} from "./mfa-keyring-backup.js";
import {
  encryptTotpSecretWithKeyring,
  decryptTotpSecretWithKeyring,
  rotateTotpSecretEncryption
} from "./mfa-keyring.js";

const BACKUP_KEY = "aa".repeat(32);
const OLD_KEY = "11".repeat(32);
const NEW_KEY = "22".repeat(32);
const OLD_RING = { activeKeyId: "v1", keys: { v1: OLD_KEY } };
const ROTATED_RING = { activeKeyId: "v2", keys: { v1: OLD_KEY, v2: NEW_KEY } };
const SECRET = "JBSWY3DPEHPK3PXP";

test("MFA keyring backup is encrypted and contains no plaintext key material", () => {
  const backup = createEncryptedMfaKeyringBackup(ROTATED_RING, BACKUP_KEY);
  const serialized = JSON.stringify(backup);
  assert.equal(serialized.includes(OLD_KEY), false);
  assert.equal(serialized.includes(NEW_KEY), false);
  assert.equal(serialized.includes("activeKeyId"), false);
  assert.equal(backup.algorithm, "aes-256-gcm");
});

test("replacement-host recovery restores the keyring and decrypts retained MFA records", () => {
  const oldRecord = encryptTotpSecretWithKeyring(SECRET, OLD_RING);
  const backup = createEncryptedMfaKeyringBackup(ROTATED_RING, BACKUP_KEY);
  const replacementRing = restoreEncryptedMfaKeyringBackup(backup, BACKUP_KEY);
  assert.deepEqual(replacementRing, ROTATED_RING);
  assert.equal(decryptTotpSecretWithKeyring(oldRecord, replacementRing), SECRET);
  const rotatedRecord = rotateTotpSecretEncryption(oldRecord, replacementRing);
  assert.equal(rotatedRecord.keyId, "v2");
  const retiredRing = { activeKeyId: "v2", keys: { v2: NEW_KEY } };
  assert.equal(decryptTotpSecretWithKeyring(rotatedRecord, retiredRing), SECRET);
  assert.throws(() => decryptTotpSecretWithKeyring(oldRecord, retiredRing), { code: "MFA_KEY_UNAVAILABLE" });
});

test("MFA keyring backup rejects a wrong backup key and ciphertext tampering", () => {
  const backup = createEncryptedMfaKeyringBackup(ROTATED_RING, BACKUP_KEY);
  assert.throws(() => restoreEncryptedMfaKeyringBackup(backup, "bb".repeat(32)),
    { code: "MFA_KEYRING_BACKUP_RECOVERY_FAILED" });
  const firstCharacter = backup.ciphertext[0] === "A" ? "B" : "A";
  const tampered = { ...backup, ciphertext: firstCharacter + backup.ciphertext.slice(1) };
  assert.throws(() => restoreEncryptedMfaKeyringBackup(tampered, BACKUP_KEY),
    { code: "MFA_KEYRING_BACKUP_RECOVERY_FAILED" });
});

test("MFA backup key must be independent from all MFA encryption keys", () => {
  assert.throws(() => createEncryptedMfaKeyringBackup(OLD_RING, OLD_KEY), /different from every MFA encryption key/);
});

test("MFA backup rejects malformed nonce, tag and base64url data", () => {
  const backup = createEncryptedMfaKeyringBackup(ROTATED_RING, BACKUP_KEY);
  assert.throws(() => restoreEncryptedMfaKeyringBackup({ ...backup, nonce: "AA" }, BACKUP_KEY),
    { code: "MFA_KEYRING_BACKUP_RECOVERY_FAILED" });
  assert.throws(() => restoreEncryptedMfaKeyringBackup({ ...backup, tag: "not-base64!" }, BACKUP_KEY),
    { code: "MFA_KEYRING_BACKUP_RECOVERY_FAILED" });
});

test("MFA keyring backup requires a separate valid backup key and valid keyring", () => {
  assert.throws(() => createEncryptedMfaKeyringBackup(OLD_RING, "bad"), /backup key/);
  assert.throws(() => createEncryptedMfaKeyringBackup({ activeKeyId: "missing", keys: {} }, BACKUP_KEY), /keyring/);
});
