/*
 * BALABASE AUTHENTICATED BACKUP ARTIFACT ENCRYPTION
 * AES-256-GCM with a versioned, authenticated envelope.
 * Encryption keys are supplied only through protected runtime secrets.
 * FOR THE GLORY OF YAHUAH
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = 1;
const AAD = Buffer.from("BalaBase PostgreSQL backup artifact v1", "utf8");

function decodeKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new TypeError("Backup encryption key must be a canonical base64-encoded 32-byte key.");
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    key.fill(0);
    throw new TypeError("Backup encryption key must decode to exactly 32 bytes.");
  }
  return key;
}

export function encryptBackupArtifact(plaintext, keyValue) {
  if (!Buffer.isBuffer(plaintext) || plaintext.length === 0) {
    throw new TypeError("A non-empty Buffer is required for backup encryption.");
  }
  const key = decodeKey(keyValue);
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: 16 });
    cipher.setAAD(AAD);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const envelope = {
      format: "balabase-encrypted-backup",
      version: VERSION,
      algorithm: ALGORITHM,
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64")
    };
    ciphertext.fill(0);
    return Buffer.from(JSON.stringify(envelope), "utf8");
  } finally {
    key.fill(0);
  }
}

export function decryptBackupArtifact(envelopeBytes, keyValue) {
  if (!Buffer.isBuffer(envelopeBytes) || envelopeBytes.length === 0) {
    throw new TypeError("A non-empty encrypted backup Buffer is required.");
  }
  const key = decodeKey(keyValue);
  let ciphertext;
  try {
    let envelope;
    try {
      envelope = JSON.parse(envelopeBytes.toString("utf8"));
    } catch {
      throw new Error("Encrypted backup envelope is not valid JSON.");
    }
    if (!envelope || envelope.format !== "balabase-encrypted-backup" ||
        envelope.version !== VERSION || envelope.algorithm !== ALGORITHM ||
        typeof envelope.iv !== "string" || typeof envelope.authTag !== "string" ||
        typeof envelope.ciphertext !== "string") {
      throw new Error("Encrypted backup envelope is invalid or unsupported.");
    }
    const decodeField = (value, expectedLength, name) => {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
        throw new Error("Encrypted backup " + name + " encoding is invalid.");
      }
      const bytes = Buffer.from(value, "base64");
      if (bytes.toString("base64") !== value || (expectedLength !== null && bytes.length !== expectedLength)) {
        bytes.fill(0);
        throw new Error("Encrypted backup " + name + " length or encoding is invalid.");
      }
      return bytes;
    };
    const iv = decodeField(envelope.iv, 12, "IV");
    const authTag = decodeField(envelope.authTag, 16, "authentication tag");
    ciphertext = decodeField(envelope.ciphertext, null, "ciphertext");
    if (ciphertext.length === 0) throw new Error("Encrypted backup ciphertext is empty.");
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: 16 });
      decipher.setAAD(AAD);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
      throw new Error("Encrypted backup authentication failed; key or artifact is invalid.");
    } finally {
      iv.fill(0);
      authTag.fill(0);
    }
  } finally {
    ciphertext?.fill(0);
    key.fill(0);
  }
}
