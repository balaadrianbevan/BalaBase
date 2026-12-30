import test from "node:test";
import assert from "node:assert/strict";
import {
  decryptTotpSecretWithKeyring,
  encryptTotpSecretWithKeyring,
  rotateTotpSecretEncryption
} from "./mfa-keyring.js";

const OLD_KEY = "11".repeat(32);
const NEW_KEY = "22".repeat(32);
const SECRET = "JBSWY3DPEHPK3PXP";

test("encrypts new MFA records with the active key ID", () => {
  const keyring = { activeKeyId: "v2", keys: { v1: OLD_KEY, v2: NEW_KEY } };
  const record = encryptTotpSecretWithKeyring(SECRET, keyring);
  assert.equal(record.keyId, "v2");
  assert.equal(decryptTotpSecretWithKeyring(record, keyring), SECRET);
});

test("decrypts records encrypted with a retained previous key", () => {
  const oldRing = { activeKeyId: "v1", keys: { v1: OLD_KEY } };
  const record = encryptTotpSecretWithKeyring(SECRET, oldRing);
  const rotatedRing = { activeKeyId: "v2", keys: { v1: OLD_KEY, v2: NEW_KEY } };
  assert.equal(decryptTotpSecretWithKeyring(record, rotatedRing), SECRET);
});

test("rotates an old record to the active key without exposing plaintext", () => {
  const oldRing = { activeKeyId: "v1", keys: { v1: OLD_KEY } };
  const oldRecord = encryptTotpSecretWithKeyring(SECRET, oldRing);
  const rotatedRing = { activeKeyId: "v2", keys: { v1: OLD_KEY, v2: NEW_KEY } };
  const next = rotateTotpSecretEncryption(oldRecord, rotatedRing);
  assert.equal(next.keyId, "v2");
  assert.notDeepEqual(next.encrypted, oldRecord.encrypted);
  assert.equal(decryptTotpSecretWithKeyring(next, rotatedRing), SECRET);
  assert.equal(JSON.stringify(next).includes(SECRET), false);
});

test("does not rotate a record that already uses the active key", () => {
  const ring = { activeKeyId: "v2", keys: { v2: NEW_KEY } };
  const record = encryptTotpSecretWithKeyring(SECRET, ring);
  assert.equal(rotateTotpSecretEncryption(record, ring), record);
});

test("fails closed when an old key is missing", () => {
  const oldRing = { activeKeyId: "v1", keys: { v1: OLD_KEY } };
  const record = encryptTotpSecretWithKeyring(SECRET, oldRing);
  const incompleteRing = { activeKeyId: "v2", keys: { v2: NEW_KEY } };
  assert.throws(() => decryptTotpSecretWithKeyring(record, incompleteRing), { code: "MFA_KEY_UNAVAILABLE" });
});

test("rejects malformed keyrings", () => {
  assert.throws(() => encryptTotpSecretWithKeyring(SECRET, { activeKeyId: "v1", keys: {} }));
  assert.throws(() => encryptTotpSecretWithKeyring(SECRET, { activeKeyId: "v1", keys: { v1: "bad" } }));
});
