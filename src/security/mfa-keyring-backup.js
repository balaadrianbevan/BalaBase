import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function validateKeyring(keyring) {
  if (!keyring || typeof keyring !== "object" || Array.isArray(keyring) ||
      typeof keyring.activeKeyId !== "string" ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(keyring.activeKeyId) ||
      !keyring.keys || typeof keyring.keys !== "object" || Array.isArray(keyring.keys)) {
    throw new TypeError("A valid MFA keyring is required for backup.");
  }
  const ids = Object.keys(keyring.keys);
  if (!ids.includes(keyring.activeKeyId) || ids.length < 1 ||
      ids.some(id => !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
        typeof keyring.keys[id] !== "string" || !/^[a-f0-9]{64}$/i.test(keyring.keys[id]))) {
    throw new TypeError("The MFA keyring contains an invalid or missing key.");
  }
  return {
    activeKeyId: keyring.activeKeyId,
    keys: Object.fromEntries(ids.sort().map(id => [id, keyring.keys[id].toLowerCase()]))
  };
}

function readBackupKey(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new TypeError("A separate 32-byte hexadecimal MFA backup key is required.");
  }
  return Buffer.from(value, "hex");
}

function assertSeparateBackupKey(keyring, backupKey) {
  for (const key of Object.values(keyring.keys)) {
    if (Buffer.from(key, "hex").equals(backupKey)) {
      throw new TypeError("The MFA backup key must be different from every MFA encryption key.");
    }
  }
}

function decodeBase64Url(value, label, expectedLength = null) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new TypeError(`The MFA backup ${label} encoding is invalid.`);
  }
  const decoded = Buffer.from(value, "base64url");
  if (decoded.toString("base64url") !== value ||
      (expectedLength !== null && decoded.length !== expectedLength) ||
      decoded.length === 0) {
    throw new TypeError(`The MFA backup ${label} length or encoding is invalid.`);
  }
  return decoded;
}

/** Encrypts the complete keyring with a separate backup key. The backup key must be held outside the backup being protected. */
export function createEncryptedMfaKeyringBackup(keyring, backupKey) {
  const normalized = validateKeyring(keyring);
  const backupKeyBytes = readBackupKey(backupKey);
  assertSeparateBackupKey(normalized, backupKeyBytes);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", backupKeyBytes, nonce);
  cipher.setAAD(Buffer.from("balabase:mfa:keyring-backup:v1", "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(normalized), "utf8"),
    cipher.final()
  ]);
  return Object.freeze({
    version: 1,
    algorithm: "aes-256-gcm",
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url")
  });
}

export function restoreEncryptedMfaKeyringBackup(backup, backupKey) {
  if (!backup || backup.version !== 1 || backup.algorithm !== "aes-256-gcm") {
    throw new TypeError("The encrypted MFA keyring backup is invalid.");
  }
  try {
    const backupKeyBytes = readBackupKey(backupKey);
    const nonce = decodeBase64Url(backup.nonce, "nonce", 12);
    const ciphertext = decodeBase64Url(backup.ciphertext, "ciphertext");
    const tag = decodeBase64Url(backup.tag, "authentication tag", 16);
    const decipher = createDecipheriv("aes-256-gcm", backupKeyBytes, nonce);
    decipher.setAAD(Buffer.from("balabase:mfa:keyring-backup:v1", "utf8"));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]).toString("utf8");
    const keyring = validateKeyring(JSON.parse(plaintext));
    assertSeparateBackupKey(keyring, backupKeyBytes);
    return Object.freeze(keyring);
  } catch {
    const error = new Error("MFA keyring backup authentication or recovery failed.");
    error.code = "MFA_KEYRING_BACKUP_RECOVERY_FAILED";
    throw error;
  }
}
