import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteDatabaseBackupService } from "./remote-database-backup-service.js";

const hash = value => createHash("sha256").update(value).digest("hex");

function memoryStorage() {
  const objects = new Map();
  return {
    objects,
    capabilities: { conditionalCreate: true, sha256Checksums: true },
    async putFile({ key, filePath, ifAbsent }) {
      assert.equal(ifAbsent, true);
      if (objects.has(key)) throw Object.assign(new Error("exists"), { code: "OBJECT_ALREADY_EXISTS" });
      const body = await readFile(filePath);
      objects.set(key, body);
      return { key, size: body.length, checksumSha256: hash(body) };
    },
    async headObject({ key }) {
      const body = objects.get(key);
      return body ? { size: body.length, checksumSha256: hash(body) } : null;
    },
    async downloadToFile({ key, destinationPath, expectedChecksum }) {
      const body = objects.get(key);
      if (!body) throw new Error("missing");
      if (hash(body) !== expectedChecksum) throw new Error("checksum mismatch");
      await writeFile(destinationPath, body, { flag: "wx", mode: 0o600 });
      return { destinationPath, size: body.length, checksumSha256: hash(body) };
    }
  };
}

test("encrypted remote backup publishes ciphertext receipt and restores verified plaintext", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-encrypted-remote-"));
  const backupPath = join(directory, "backup.sqlite");
  const destinationPath = join(directory, "restored.sqlite");
  const plaintext = Buffer.from("synthetic verified database backup bytes");
  await writeFile(backupPath, plaintext, { mode: 0o600 });
  const key = randomBytes(32).toString("base64");
  const storage = memoryStorage();
  let restored = false;
  const service = new RemoteDatabaseBackupService({
    objectStorage: storage, encryptionKey: key, encryptionKeyId: "key-2027-01",
    verifyBackup: async path => {
      const bytes = await readFile(path);
      return { valid: bytes.equals(plaintext), sha256: hash(bytes), sizeBytes: bytes.length, integrityCheck: "ok" };
    },
    restoreService: { async restoreDatabase(args) { restored = true; assert.equal(hash(await readFile(args.backupPath)), hash(plaintext)); return { success: true }; } }
  });
  try {
    const receipt = await service.publishBackup({
      backupPath, backupId: "encrypted-test", expectedSHA256: hash(plaintext), expectedSizeBytes: plaintext.length
    });
    assert.equal(receipt.encryption.algorithm, "aes-256-gcm");
    assert.equal(receipt.encryption.keyId, "key-2027-01");
    assert.notEqual(receipt.ciphertextSha256, receipt.sha256);
    assert.equal(storage.objects.get(receipt.objectKey).includes(plaintext), false);
    assert.equal((await service.verifyRemoteBackup(receipt)).valid, true);
    const result = await service.restoreBackup({
      objectKey: receipt.objectKey, remoteReceipt: receipt, destinationPath,
      expectedSHA256: receipt.sha256, confirmOfflineRestore: true
    });
    assert.equal(result.success, true);
    assert.equal(result.encrypted, true);
    assert.equal(restored, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("encrypted restore fails closed for missing or mismatched key identifiers", async () => {
  const storage = memoryStorage();
  const service = new RemoteDatabaseBackupService({ objectStorage: storage, encryptionKey: randomBytes(32).toString("base64"), encryptionKeyId: "active" });
  const receipt = {
    objectKey: "balabase/database-backups/locked.sqlite.enc",
    sha256: "a".repeat(64), sizeBytes: 100,
    ciphertextSha256: "b".repeat(64), ciphertextSizeBytes: 120,
    encryption: { format: "balabase-encrypted-backup", version: 1, algorithm: "aes-256-gcm", keyId: "retired" }
  };
  await assert.rejects(() => service.restoreBackup({
    objectKey: receipt.objectKey, remoteReceipt: receipt, destinationPath: "/tmp/unused.sqlite",
    expectedSHA256: receipt.sha256, confirmOfflineRestore: true
  }), { code: "BACKUP_DECRYPTION_KEY_UNAVAILABLE" });
});

test("encrypted publish rejects backups over the configured memory safety limit", async () => {
  const storage = memoryStorage();
  const service = new RemoteDatabaseBackupService({
    objectStorage: storage, encryptionKey: randomBytes(32).toString("base64"),
    encryptionKeyId: "active", maxEncryptionBytes: 8,
    verifyBackup: async () => ({ valid: true, sha256: "c".repeat(64), sizeBytes: 9 })
  });
  await assert.rejects(() => service.publishBackup({ backupPath: "/unused", backupId: "large" }),
    { code: "BACKUP_ENCRYPTION_SIZE_LIMIT" });
});

test("legacy unencrypted receipts remain supported", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-legacy-remote-"));
  const backupPath = join(directory, "backup.sqlite");
  const bytes = Buffer.from("legacy backup");
  await writeFile(backupPath, bytes);
  const storage = memoryStorage();
  const service = new RemoteDatabaseBackupService({
    objectStorage: storage,
    verifyBackup: async path => { const data = await readFile(path); return { valid: true, sha256: hash(data), sizeBytes: data.length }; },
    restoreService: { async restoreDatabase() { return { success: true }; } }
  });
  try {
    const receipt = await service.publishBackup({ backupPath, backupId: "legacy" });
    assert.equal(receipt.encryption, undefined);
    assert.equal((await service.verifyRemoteBackup(receipt)).valid, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("authenticated restore rejects a different key even when the key identifier matches", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-wrong-backup-key-"));
  const backupPath = join(directory, "backup.sqlite");
  const plaintext = Buffer.from("synthetic backup that must authenticate");
  await writeFile(backupPath, plaintext, { mode: 0o600 });
  const storage = memoryStorage();
  const verifyBackup = async path => {
    const bytes = await readFile(path);
    return { valid: bytes.equals(plaintext), sha256: hash(bytes), sizeBytes: bytes.length };
  };
  const publisher = new RemoteDatabaseBackupService({
    objectStorage: storage, encryptionKey: randomBytes(32).toString("base64"),
    encryptionKeyId: "rotating-key", verifyBackup,
    restoreService: { async restoreDatabase() { throw new Error("restore must not execute"); } }
  });
  const receipt = await publisher.publishBackup({ backupPath, backupId: "wrong-key", expectedSHA256: hash(plaintext) });
  const wrongKeyService = new RemoteDatabaseBackupService({
    objectStorage: storage, encryptionKey: randomBytes(32).toString("base64"),
    encryptionKeyId: "rotating-key", verifyBackup,
    restoreService: { async restoreDatabase() { throw new Error("restore must not execute"); } }
  });
  try {
    await assert.rejects(() => wrongKeyService.restoreBackup({
      objectKey: receipt.objectKey, remoteReceipt: receipt, destinationPath: join(directory, "never.sqlite"),
      expectedSHA256: receipt.sha256, confirmOfflineRestore: true
    }), /authentication failed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("encrypted restore rejects modified ciphertext before invoking restore", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-tampered-backup-"));
  const backupPath = join(directory, "backup.sqlite");
  const plaintext = Buffer.from("authenticated payload integrity fixture");
  await writeFile(backupPath, plaintext, { mode: "0600" });
  const storage = memoryStorage();
  let restoreCalled = false;
  const verifyBackup = async path => {
    const bytes = await readFile(path);
    return { valid: bytes.equals(plaintext), sha256: hash(bytes), sizeBytes: bytes.length };
  };
  const service = new RemoteDatabaseBackupService({
    objectStorage: storage, encryptionKey: randomBytes(32).toString("base64"),
    encryptionKeyId: "tamper-test", verifyBackup,
    restoreService: { async restoreDatabase() { restoreCalled = true; throw new Error("restore must not run"); } }
  });
  try {
    const receipt = await service.publishBackup({ backupPath, backupId: "tampered", expectedSHA256: hash(plaintext) });
    const artifact = storage.objects.get(receipt.objectKey);
    artifact[artifact.length - 1] ^= 0x01;
    await assert.rejects(() => service.restoreBackup({
      objectKey: receipt.objectKey, remoteReceipt: receipt,
      destinationPath: join(directory, "never-restored.sqlite"),
      expectedSHA256: receipt.sha256, confirmOfflineRestore: true
    }), { code: "REMOTE_CIPHERTEXT_VERIFICATION_FAILED" });
    assert.equal(restoreCalled, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("encrypted restore rejects unsupported or malformed receipt metadata before downloading", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-invalid-receipt-"));
  const backupPath = join(directory, "backup.sqlite");
  const plaintext = Buffer.from("strict encrypted receipt validation fixture");
  await writeFile(backupPath, plaintext, { mode: 0o600 });
  const storage = memoryStorage();
  const key = randomBytes(32).toString("base64");
  let downloadCalls = 0;
  const originalDownload = storage.downloadToFile;
  storage.downloadToFile = async args => {
    downloadCalls += 1;
    return originalDownload(args);
  };
  const verifyBackup = async path => {
    const bytes = await readFile(path);
    return { valid: bytes.equals(plaintext), sha256: hash(bytes), sizeBytes: bytes.length };
  };
  const service = new RemoteDatabaseBackupService({
    objectStorage: storage, encryptionKey: key, encryptionKeyId: "strict-receipt",
    verifyBackup, restoreService: { async restoreDatabase() { throw new Error("restore must not run"); } }
  });
  try {
    const receipt = await service.publishBackup({ backupPath, backupId: "strict-receipt", expectedSHA256: hash(plaintext) });
    const invalidReceipts = [
      value => { value.encryption.format = "unknown-format"; },
      value => { value.encryption.version = 2; },
      value => { value.encryption.algorithm = "aes-128-gcm"; },
      value => { value.encryption.keyId = "../invalid"; },
      value => { value.ciphertextSha256 = "not-a-sha256"; },
      value => { value.ciphertextSizeBytes = 0; },
      value => { value.sizeBytes = 0; },
      value => { value.sha256 = "not-a-sha256"; }
    ];
    for (const mutate of invalidReceipts) {
      const invalid = structuredClone(receipt);
      mutate(invalid);
      await assert.rejects(() => service.restoreBackup({
        objectKey: receipt.objectKey, remoteReceipt: invalid,
        destinationPath: join(directory, "never-restored.sqlite"),
        expectedSHA256: receipt.sha256, confirmOfflineRestore: true
      }), { code: "INVALID_REMOTE_BACKUP_RECEIPT" });
    }
    assert.equal(downloadCalls, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
