/*
 * BALABASE MULTI-FACTOR AUTHENTICATION CRYPTOGRAPHY
 * TOTP (RFC 6238), AES-256-GCM secret protection, recovery codes.
 * Secrets are never persisted in plaintext by this module.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
  createHash
} from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1;

export class MfaCryptoError extends Error {
  constructor(message, code = "MFA_CRYPTO_ERROR") {
    super(message);
    this.name = "MfaCryptoError";
    this.code = code;
  }
}

function decodeBase32(value) {
  if (typeof value !== "string" || !/^[A-Z2-7]+$/i.test(value)) {
    throw new MfaCryptoError("Invalid authenticator secret.", "INVALID_SECRET");
  }
  const normalized = value.toUpperCase().replace(/=+$/g, "");
  let bits = "";
  for (const character of normalized) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index < 0) throw new MfaCryptoError("Invalid authenticator secret.", "INVALID_SECRET");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function encodeBase32(buffer) {
  let bits = "";
  for (const byte of buffer) bits += byte.toString(2).padStart(8, "0");
  let output = "";
  for (let offset = 0; offset < bits.length; offset += 5) {
    const chunk = bits.slice(offset, offset + 5).padEnd(5, "0");
    output += BASE32_ALPHABET[parseInt(chunk, 2)];
  }
  return output;
}

function readEncryptionKey(key) {
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/i.test(key)) {
    throw new MfaCryptoError(
      "BalaBase MFA encryption key must be configured as 64 hexadecimal characters.",
      "MFA_ENCRYPTION_KEY_REQUIRED"
    );
  }
  return Buffer.from(key, "hex");
}

export function generateTotpSecret() {
  return encodeBase32(randomBytes(20));
}

export function encryptTotpSecret(secret, encryptionKey) {
  const key = readEncryptionKey(encryptionKey);
  decodeBase32(secret);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("balabase:mfa:totp:v1", "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(secret.toUpperCase(), "utf8"),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  return Object.freeze({
    version: 1,
    algorithm: "aes-256-gcm",
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: tag.toString("base64url")
  });
}

export function decryptTotpSecret(record, encryptionKey) {
  const key = readEncryptionKey(encryptionKey);
  if (
    !record ||
    record.version !== 1 ||
    record.algorithm !== "aes-256-gcm" ||
    typeof record.nonce !== "string" ||
    typeof record.ciphertext !== "string" ||
    typeof record.tag !== "string"
  ) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.", "INVALID_ENCRYPTED_SECRET");
  }
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(record.nonce, "base64url")
    );
    decipher.setAAD(Buffer.from("balabase:mfa:totp:v1", "utf8"));
    decipher.setAuthTag(Buffer.from(record.tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, "base64url")),
      decipher.final()
    ]).toString("utf8");
    decodeBase32(plaintext);
    return plaintext;
  } catch {
    throw new MfaCryptoError("MFA secret authentication failed.", "MFA_SECRET_DECRYPTION_FAILED");
  }
}

export function generateTotpCode(secret, timestampMs = Date.now()) {
  if (!Number.isFinite(timestampMs) || timestampMs < 0) {
    throw new TypeError("A valid timestamp is required.");
  }
  const counter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret))
    .update(counterBuffer)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % (10 ** TOTP_DIGITS)).padStart(TOTP_DIGITS, "0");
}

export function findMatchingTotpCounter(secret, suppliedCode, timestampMs = Date.now()) {
  if (typeof suppliedCode !== "string" || !/^\\d{6}$/.test(suppliedCode)) return null;
  if (!Number.isFinite(timestampMs) || timestampMs < 0) return null;
  const currentCounter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS);
  const supplied = Buffer.from(suppliedCode, "ascii");
  for (let window = -TOTP_WINDOW; window <= TOTP_WINDOW; window++) {
    const counter = currentCounter + window;
    if (counter < 0) continue;
    const candidate = Buffer.from(
      generateTotpCode(secret, counter * TOTP_STEP_SECONDS * 1000),
      "ascii"
    );
    if (candidate.length === supplied.length && timingSafeEqual(candidate, supplied)) return counter;
  }
  return null;
}

export function verifyTotpCode(secret, suppliedCode, timestampMs = Date.now()) {
  return findMatchingTotpCounter(secret, suppliedCode, timestampMs) !== null;
}

export function generateRecoveryCodes(count = 10) {
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    throw new TypeError("Recovery code count must be between 1 and 20.");
  }
  return Array.from({ length: count }, () =>
    randomBytes(16).toString("hex").toUpperCase()
  );
}

export function hashRecoveryCode(code) {
  if (typeof code !== "string" || !/^[A-F0-9]{32}$/i.test(code)) {
    throw new MfaCryptoError("Invalid recovery code.", "INVALID_RECOVERY_CODE");
  }
  return createHash("sha256")
    .update(code.toUpperCase(), "utf8")
    .digest("hex");
}

export const MFA_CRYPTO_CONFIG = Object.freeze({
  totpAlgorithm: "HMAC-SHA1",
  totpDigits: TOTP_DIGITS,
  totpPeriodSeconds: TOTP_STEP_SECONDS,
  acceptedClockWindow: TOTP_WINDOW,
  secretEncryption: "AES-256-GCM",
  recoveryCodeCount: 10,
  recoveryCodeStorage: "SHA-256 hash only"
});
