import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { RemoteDatabaseBackupService } from "./remote-database-backup-service.js";
import { verifySQLiteBackup } from "./database-backup-integrity.js";

const digest = data => createHash("sha256").update(data).digest("hex");
test("publishes, verifies and restores a remote SQLite backup", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-remote-backup-"));
  const backupPath = join(directory, "source.sqlite");
  const destinationPath = join(directory, "restored.sqlite");
  const database = new DatabaseSync(backupPath);
  database.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY); INSERT INTO database_collections VALUES ('c1');");
  database.close();
  const objects = new Map();
  const storage = {
    capabilities: { conditionalCreate: true, sha256Checksums: true },
    async putFile({ key, filePath, ifAbsent }) {
      assert.equal(ifAbsent, true);
      const body = await readFile(filePath);
      if (objects.has(key)) throw Object.assign(new Error("exists"), { code: "OBJECT_ALREADY_EXISTS" });
      objects.set(key, body);
      return { key, size: body.length, checksumSha256: digest(body) };
    },
    async headObject({ key }) {
      const body = objects.get(key);
      return body ? { size: body.length, checksumSha256: digest(body) } : null;
    },
    async downloadToFile({ key, destinationPath, expectedChecksum }) {
      const body = objects.get(key);
      if (!body) throw Object.assign(new Error("missing"), { code: "OBJECT_NOT_FOUND" });
      if (digest(body) !== expectedChecksum) throw Object.assign(new Error("checksum mismatch"), { code: "OBJECT_CHECKSUM_MISMATCH" });
      await writeFile(destinationPath, body, { flag: "wx", mode: 0o600 });
      return { destinationPath, size: body.length, checksumSha256: digest(body) };
    }
  };
  const service = new RemoteDatabaseBackupService({
    objectStorage: storage,
    clock: () => new Date("2026-12-30T00:00:00.000Z")
  });
  try {
    const local = await verifySQLiteBackup(backupPath);
    const published = await service.publishBackup({
      backupPath, backupId: "backup-1", expectedSHA256: local.sha256,
      expectedSizeBytes: local.sizeBytes
    });
    assert.equal(published.success, true);
    assert.equal(published.sha256, local.sha256);
    assert.equal((await service.restoreBackup({
      objectKey: published.objectKey, destinationPath,
      expectedSHA256: published.sha256, confirmOfflineRestore: true
    })).success, true);
    const restored = await verifySQLiteBackup(destinationPath);
    assert.equal(restored.valid, true);
    assert.equal(restored.sha256, local.sha256);
    await assert.rejects(() => service.publishBackup({
      backupPath, backupId: "backup-1"
    }), { code: "OBJECT_ALREADY_EXISTS" });
    assert.equal((await service.verifyRemoteBackup(published)).valid, true);
    objects.delete(published.objectKey);
    assert.equal((await service.verifyRemoteBackup(published)).valid, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("requires explicit offline confirmation and rejects incorrect backup fingerprints", async () => {
  const service = new RemoteDatabaseBackupService({
    objectStorage: {
      capabilities: { conditionalCreate: true, sha256Checksums: true },
      async putFile() { return {}; },
      async headObject() { return null; },
      async downloadToFile() { throw new Error("should not run"); }
    }
  });
  await assert.rejects(() => service.restoreBackup({
    objectKey: "balabase/database-backups/backup.sqlite", destinationPath: "/tmp/restore.sqlite",
    expectedSHA256: "a".repeat(64)
  }), { code: "OFFLINE_CONFIRMATION_REQUIRED" });
  await assert.rejects(() => service.restoreBackup({
    objectKey: "balabase/database-backups/backup.sqlite", destinationPath: "/tmp/restore.sqlite",
    expectedSHA256: "bad", confirmOfflineRestore: true
  }), { code: "INVALID_BACKUP_SHA256" });
  await assert.rejects(() => service.restoreBackup({
    objectKey: "other-prefix/backup.sqlite", destinationPath: "/tmp/restore.sqlite",
    expectedSHA256: "a".repeat(64), confirmOfflineRestore: true
  }), { code: "INVALID_REMOTE_BACKUP_KEY" });
});
