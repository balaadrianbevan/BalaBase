import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode
} from "./mfa-cryptography.js";

const key = "11".repeat(32);

test("TOTP matches RFC 6238 SHA-1 test vector at 59 seconds", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(generateTotpCode(secret, 59000), "287082");
});

test("TOTP accepts valid current-window codes and rejects malformed codes", () => {
  const secret = generateTotpSecret();
  const timestamp = 1_800_000_000_000;
  const code = generateTotpCode(secret, timestamp);
  assert.equal(verifyTotpCode(secret, code, timestamp), true);
  assert.equal(verifyTotpCode(secret, "12AB56", timestamp), false);
  assert.equal(verifyTotpCode(secret, "0000000", timestamp), false);
});

test("TOTP secret encryption round-trips with AES-256-GCM", () => {
  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret, key);
  assert.notEqual(encrypted.ciphertext, secret);
  assert.equal(decryptTotpSecret(encrypted, key), secret);
});

test("TOTP secret authentication rejects modified ciphertext", () => {
  const encrypted = encryptTotpSecret(generateTotpSecret(), key);
  const tampered = { ...encrypted, ciphertext: (encrypted.ciphertext[0] === "A" ? "B" : "A") + encrypted.ciphertext.slice(1) };
  assert.throws(() => decryptTotpSecret(tampered, key));
});

test("MFA encryption refuses missing or malformed keys", () => {
  assert.throws(
    () => encryptTotpSecret(generateTotpSecret(), "not-a-key"),
    error => error.code === "MFA_ENCRYPTION_KEY_REQUIRED"
  );
});

test("Recovery codes are random, unique, and stored as hashes", () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.match(hashRecoveryCode(codes[0]), /^[a-f0-9]{64}$/);
  assert.notEqual(hashRecoveryCode(codes[0]), codes[0]);
});

test("Recovery code count is bounded", () => {
  assert.throws(() => generateRecoveryCodes(0));
  assert.throws(() => generateRecoveryCodes(21));
});
