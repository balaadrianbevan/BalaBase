import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseFileStorageBackupService } from "./database-file-storage-backup-service.js";

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), "balabase-file-snapshot-"));
  const storagePath = join(root, "files");
  const backupDirectory = join(root, "backups");
  mkdirSync(storagePath);
  mkdirSync(backupDirectory);
  const databasePath = join(root, "files.sqlite");
  const database = new DatabaseSync(databasePath);
  database.exec(`
    CREATE TABLE stored_files (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  const storedName = `${randomUUID()}.bin`;
  const data = Buffer.from("BalaBase file snapshot test data");
  writeFileSync(join(storagePath, storedName), data);
  database.prepare(`
    INSERT INTO stored_files (
      id, owner_id, project_id, original_name, stored_name,
      content_type, size, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run("file-1", "owner-1", "project-1", "sample.txt", storedName,
    "text/plain", data.length, new Date().toISOString());
  database.close();

  const databaseBackupPath = join(backupDirectory, "files-backup.sqlite");
  const backupDb = new DatabaseSync(databaseBackupPath);
  backupDb.exec("CREATE TABLE stored_files (stored_name TEXT, size INTEGER);");
  backupDb.prepare("INSERT INTO stored_files (stored_name, size) VALUES (?, ?)").run(storedName, data.length);
  backupDb.close();

  const digest = createHash("sha256").update(readFileSync(databaseBackupPath)).digest("hex");
  const service = new DatabaseFileStorageBackupService({ storagePath, backupDirectory });
  return { root, storagePath, backupDirectory, databaseBackupPath, storedName, data, digest, service };
}


test("creates and verifies a file snapshot from database metadata", async () => {
  const f = createFixture();
  try {
    const result = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    assert.equal(result.success, true);
    assert.equal(result.fileCount, 1);
    assert.equal(f.service.verifySnapshot(result.directoryPath).valid, true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});


test("snapshots remote-only file content without a local source copy", async () => {
  const f = createFixture();
  try {
    rmSync(join(f.storagePath, f.storedName));
    const service = new DatabaseFileStorageBackupService({
      storagePath: f.storagePath,
      backupDirectory: f.backupDirectory,
      contentStore: {
        async getObject({ storedName }) {
          assert.equal(storedName, f.storedName);
          return Buffer.from(f.data);
        }
      }
    });
    const snapshot = await service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    assert.equal(existsSync(join(f.storagePath, f.storedName)), false);
    assert.equal(service.verifySnapshot(snapshot.directoryPath).valid, true);
    assert.deepEqual(readFileSync(join(snapshot.directoryPath, f.storedName)), f.data);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("restores a verified file snapshot into a new isolated directory", async () => {
  const f = createFixture();
  const restoreParent = join(f.root, "restore-targets");
  const destination = join(restoreParent, "restored-files");
  mkdirSync(restoreParent);

  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    const result = f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: destination
    });

    assert.equal(result.success, true);
    assert.equal(result.verified, true);
    assert.equal(result.snapshotId, snapshot.snapshotId);
    assert.equal(result.fileCount, 1);
    assert.deepEqual(
      readFileSync(join(destination, f.storedName)),
      f.data
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("refuses to restore over an existing destination", async () => {
  const f = createFixture();
  const restoreParent = join(f.root, "restore-targets");
  const destination = join(restoreParent, "restored-files");
  mkdirSync(restoreParent);
  mkdirSync(destination);

  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    assert.throws(() => f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: destination
    }), /already exists/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects a restore destination that overlaps source or backup storage", async () => {
  const f = createFixture();
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    assert.throws(() => f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: f.storagePath
    }), /separate from source storage/);
    assert.throws(() => f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: f.backupDirectory
    }), /separate from source storage/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("refuses a tampered snapshot before creating the restore destination", async () => {
  const f = createFixture();
  const restoreParent = join(f.root, "restore-targets");
  const destination = join(restoreParent, "restored-files");
  mkdirSync(restoreParent);

  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    writeFileSync(join(snapshot.directoryPath, f.storedName), "tampered");
    assert.throws(() => f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: destination
    }), /integrity verification failed/);
    assert.equal(existsSync(destination), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("fails closed when a database-referenced file is missing", async () => {
  const f = createFixture();
  try {
    rmSync(join(f.storagePath, f.storedName));
    await assert.rejects(f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    }), /ENOENT|no such file/i);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects a database backup hash mismatch", async () => {
  const f = createFixture();
  try {
    await assert.rejects(f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: "0".repeat(64),
      snapshotId: randomUUID()
    }), /hash does not match/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});


test("detects modified snapshot contents", async () => {
  const f = createFixture();
  try {
    const result = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    writeFileSync(join(result.directoryPath, f.storedName), "changed");
    assert.throws(
      () => f.service.verifySnapshot(result.directoryPath),
      /integrity verification failed/
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("prunes snapshot directories no longer referenced by retained database manifests", async () => {
  const f = createFixture();
  try {
    const result = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.digest,
      snapshotId: randomUUID()
    });
    const pruned = f.service.pruneSnapshots({ retainedSnapshotIds: [] });
    assert.equal(pruned.removed, 1);
    assert.equal(existsSync(result.directoryPath), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
