import { decryptTotpSecret, encryptTotpSecret } from "./mfa-cryptography.js";

function validateKeyring(keyring) {
  if (!keyring || typeof keyring !== "object" || Array.isArray(keyring)) {
    throw new TypeError("An MFA keyring is required.");
  }
  const { activeKeyId, keys } = keyring;
  if (typeof activeKeyId !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(activeKeyId) ||
      !keys || typeof keys !== "object" || Array.isArray(keys)) {
    throw new TypeError("The MFA keyring configuration is invalid.");
  }
  const ids = Object.keys(keys);
  if (!ids.includes(activeKeyId) || ids.some(id => !/^[a-zA-Z0-9_-]{1,64}$/.test(id))) {
    throw new TypeError("The active MFA key is missing or a key ID is invalid.");
  }
  for (const id of ids) {
    if (typeof keys[id] !== "string" || !/^[a-f0-9]{64}$/i.test(keys[id])) {
      throw new TypeError(`MFA key "${id}" must be 64 hexadecimal characters.`);
    }
  }
  return keyring;
}

export function encryptTotpSecretWithKeyring(secret, keyring) {
  validateKeyring(keyring);
  return Object.freeze({
    version: 1,
    keyId: keyring.activeKeyId,
    encrypted: encryptTotpSecret(secret, keyring.keys[keyring.activeKeyId])
  });
}

export function decryptTotpSecretWithKeyring(record, keyring) {
  validateKeyring(keyring);
  if (!record || record.version !== 1 || typeof record.keyId !== "string" || !record.encrypted) {
    throw new TypeError("The versioned MFA encrypted record is invalid.");
  }
  const key = keyring.keys[record.keyId];
  if (!key) {
    const error = new Error("The MFA decryption key is unavailable.");
    error.code = "MFA_KEY_UNAVAILABLE";
    throw error;
  }
  return decryptTotpSecret(record.encrypted, key);
}

export function rotateTotpSecretEncryption(record, keyring) {
  validateKeyring(keyring);
  const plaintext = decryptTotpSecretWithKeyring(record, keyring);
  if (record.keyId === keyring.activeKeyId) return record;
  return encryptTotpSecretWithKeyring(plaintext, keyring);
}
