import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encryptBackupArtifact, decryptBackupArtifact } from "./backup-artifact-encryption.js";

const key = randomBytes(32).toString("base64");
const otherKey = randomBytes(32).toString("base64");
const plaintext = Buffer.from(JSON.stringify({ users: [{ id: "u1", password_hash: "verifier" }] }));

test("AES-256-GCM backup artifact round-trips with authenticated envelope", () => {
  const encrypted = encryptBackupArtifact(plaintext, key);
  assert.notDeepEqual(encrypted, plaintext);
  assert.deepEqual(decryptBackupArtifact(encrypted, key), plaintext);
});

test("wrong key is rejected", () => {
  assert.throws(() => decryptBackupArtifact(encryptBackupArtifact(plaintext, key), otherKey), /authentication failed/);
});

test("tampered ciphertext and authentication tag are rejected", () => {
  const encrypted = encryptBackupArtifact(plaintext, key);
  const envelope = JSON.parse(encrypted.toString("utf8"));
  const bytes = Buffer.from(envelope.ciphertext, "base64");
  bytes[0] ^= 1;
  envelope.ciphertext = bytes.toString("base64");
  assert.throws(() => decryptBackupArtifact(Buffer.from(JSON.stringify(envelope)), key), /authentication failed/);
  const tagEnvelope = JSON.parse(encrypted.toString("utf8"));
  const tag = Buffer.from(tagEnvelope.authTag, "base64");
  tag[0] ^= 1;
  tagEnvelope.authTag = tag.toString("base64");
  assert.throws(() => decryptBackupArtifact(Buffer.from(JSON.stringify(tagEnvelope)), key), /authentication failed/);
});

test("invalid envelope, plaintext legacy artifact, and unsupported version fail closed", () => {
  assert.throws(() => decryptBackupArtifact(Buffer.from("not-json"), key), /not valid JSON/);
  assert.throws(() => decryptBackupArtifact(plaintext, key), /invalid or unsupported/);
  const envelope = JSON.parse(encryptBackupArtifact(plaintext, key).toString("utf8"));
  envelope.version = 2;
  assert.throws(() => decryptBackupArtifact(Buffer.from(JSON.stringify(envelope)), key), /invalid or unsupported/);
});

test("malformed and weak keys are rejected", () => {
  assert.throws(() => encryptBackupArtifact(plaintext, "short"), /32-byte key/);
  assert.throws(() => decryptBackupArtifact(Buffer.from("{}"), randomBytes(16).toString("base64")), /32-byte key/);
  assert.throws(() => encryptBackupArtifact(plaintext, randomBytes(16).toString("base64")), /32-byte key/);
});

test("empty plaintext and malformed envelope fields are rejected", () => {
  assert.throws(() => encryptBackupArtifact(Buffer.alloc(0), key), /non-empty Buffer/);
  const envelope = JSON.parse(encryptBackupArtifact(plaintext, key).toString("utf8"));
  envelope.iv = "bad";
  assert.throws(() => decryptBackupArtifact(Buffer.from(JSON.stringify(envelope)), key), /IV length or encoding/);
});
