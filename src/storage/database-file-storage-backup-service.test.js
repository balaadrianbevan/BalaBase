import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DatabaseFileStorageBackupService } from "./database-file-storage-backup-service.js";
import { TigrisRemoteRestoreService } from "./tigris-remote-restore-service.js";

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "balabase-file-content-backup-"));
  const storagePath = join(root, "storage");
  const backupDirectory = join(root, "backups");
  mkdirSync(storagePath);
  mkdirSync(backupDirectory);
  const storedName = `${randomUUID()}.bin`;
  const payload = Buffer.from("BalaBase verified file payload");
  writeFileSync(join(storagePath, storedName), payload);
  const databaseBackupPath = join(backupDirectory, "file-metadata.sqlite");
  const database = new DatabaseSync(databaseBackupPath);
  database.exec(`
    CREATE TABLE stored_files (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL CHECK(size > 0),
      created_at TEXT NOT NULL
    );
  `);
  database.prepare(`
    INSERT INTO stored_files
      (id, owner_id, project_id, original_name, stored_name, content_type, size, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run("file-1", "owner-1", "project-1", "payload.bin", storedName,
    "application/octet-stream", payload.length, new Date().toISOString());
  database.close();
  const databaseBackupSha256 = digest(readFileSync(databaseBackupPath));
  const service = new DatabaseFileStorageBackupService({ storagePath, backupDirectory });
  return { root, storagePath, backupDirectory, storedName, payload, databaseBackupPath, databaseBackupSha256, service };
}

function remoteStorage() {
  const objects = new Map();
  const storage = {
    objects,
    async putObject({ key, body, ifAbsent = false }) {
      if (ifAbsent && objects.has(key)) throw Object.assign(new Error("Object already exists"), { code: "OBJECT_ALREADY_EXISTS" });
      const bytes = Buffer.from(body);
      objects.set(key, bytes);
      return { key, size: bytes.length, checksumSha256: digest(bytes) };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      return body ? { key, body: Buffer.from(body), sha256: digest(body), checksumSha256: digest(body) } : null;
    },
    async headObject({ key }) {
      const body = objects.get(key);
      return body ? { key, size: body.length, checksumSha256: digest(body) } : null;
    },
    async deleteObject({ key }) {
      const deleted = objects.delete(key);
      return { deleted, key };
    },
    async listObjects({ prefix = "", limit = 10000 }) {
      return [...objects.entries()].filter(([key]) => key.startsWith(prefix))
        .slice(0, limit).map(([key, body]) => ({ key, size: body.length }));
    }
  };
  return storage;
}

test("creates a file snapshot from the exact verified metadata database backup", async () => {
  const f = fixture();
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    assert.equal(snapshot.success, true);
    assert.equal(snapshot.fileCount, 1);
    assert.equal((await f.service.verifySnapshot(snapshot.directoryPath)).valid, true);
    assert.deepEqual(readFileSync(join(snapshot.directoryPath, f.storedName)), f.payload);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects a file changed while its backup snapshot is being copied", async () => {
  const f = fixture();
  const snapshotId = randomUUID();
  const mutatingService = new DatabaseFileStorageBackupService({
    storagePath: f.storagePath,
    backupDirectory: f.backupDirectory,
    copyFile(sourcePath, destinationPath) {
      copyFileSync(sourcePath, destinationPath);
      writeFileSync(sourcePath, Buffer.alloc(f.payload.length, 0x78));
    }
  });
  const snapshotDirectory = join(f.backupDirectory, "file-contents", snapshotId);
  try {
    await assert.rejects(mutatingService.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId
    }), /Stored file changed while its snapshot was being created/);
    assert.equal(existsSync(snapshotDirectory), false,
      "a failed unstable snapshot must not leave partial backup files");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("fails closed when metadata references a missing or size-mismatched file", async () => {
  const f = fixture();
  try {
    rmSync(join(f.storagePath, f.storedName));
    await assert.rejects(f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    }), /ENOENT|no such file/i);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("restores verified file contents into a separate empty directory", async () => {
  const f = fixture();
  const parent = join(f.root, "restore-targets");
  const destinationStoragePath = join(parent, "restored-files");
  mkdirSync(parent);
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    const result = await f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath
    });
    assert.equal(result.success, true);
    assert.equal(result.verified, true);
    assert.deepEqual(readFileSync(join(destinationStoragePath, f.storedName)), f.payload);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("refuses unsafe restore destinations and existing destinations", async () => {
  const f = fixture();
  const parent = join(f.root, "restore-targets");
  const destination = join(parent, "restored");
  mkdirSync(parent);
  mkdirSync(destination);
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await assert.rejects(f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: f.storagePath
    }), /separate from source storage/);
    await assert.rejects(f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: destination
    }), /already exists/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("detects tampered payloads before restoring", async () => {
  const f = fixture();
  const parent = join(f.root, "restore-targets");
  const destination = join(parent, "restored");
  mkdirSync(parent);
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    writeFileSync(join(snapshot.directoryPath, f.storedName), "tampered");
    await assert.rejects(f.service.restoreSnapshot({
      snapshotDirectory: snapshot.directoryPath,
      destinationStoragePath: destination
    }), /integrity verification failed/);
    assert.equal(existsSync(destination), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("uploads and reads back every remote payload and manifest", async () => {
  const f = fixture();
  const objectStorage = remoteStorage();
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    const remote = await f.service.uploadSnapshot({
      objectStorage,
      directoryPath: snapshot.directoryPath,
      databaseBackupKey: "database/file-metadata/backup.sqlite"
    });
    assert.equal(remote.success, true);
    assert.equal(remote.verified, true);
    assert.equal(remote.fileCount, 1);
    assert.equal(remote.manifestKey, `file-snapshots/${snapshot.snapshotId}/snapshot-manifest.json`);
    const manifestObject = await objectStorage.getObject({ key: remote.manifestKey });
    const remoteManifest = JSON.parse(manifestObject.body.toString("utf8"));
    assert.equal(remoteManifest.remoteDatabaseBackupKey, "database/file-metadata/backup.sqlite");
    assert.deepEqual(remoteManifest.uploadedFiles, remote.uploaded.map(({ key, sizeBytes, sha256 }) => ({ key, sizeBytes, sha256 })));
    const restoreParent = join(f.root, "compatible-restore");
    mkdirSync(restoreParent);
    const restoreService = new TigrisRemoteRestoreService({ objectStorage });
    const compatibleRestore = await restoreService.restoreFileSnapshot({
      snapshotId: snapshot.snapshotId,
      databaseBackupKey: "database/file-metadata/backup.sqlite",
      databaseBackupSha256: f.databaseBackupSha256,
      destinationPath: join(restoreParent, "files")
    });
    assert.equal(compatibleRestore.verified, true);
    assert.deepEqual(readFileSync(join(restoreParent, "files", f.storedName)), f.payload);
    // Snapshot IDs are immutable: do not permit a different paired database key
    // to replace an already-published manifest.
    await assert.rejects(f.service.uploadSnapshot({
      objectStorage,
      directoryPath: snapshot.directoryPath,
      databaseBackupKey: "balabase/database-backups/file-metadata/backup.sqlite"
    }), /read-after-write verification failed/);

    // Repeating the exact same upload is idempotent.
    const repeatedUpload = await f.service.uploadSnapshot({
      objectStorage,
      directoryPath: snapshot.directoryPath,
      databaseBackupKey: "database/file-metadata/backup.sqlite"
    });
    assert.equal(repeatedUpload.verified, true);
    assert.equal(objectStorage.objects.size, 2);
    const verification = await f.service.verifyRemoteSnapshot({
      objectStorage,
      snapshotId: snapshot.snapshotId,
      databaseBackupSha256: f.databaseBackupSha256
    });
    assert.equal(verification.valid, true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("preserves a pre-existing remote manifest when conditional creation detects a collision", async () => {
  const f = fixture();
  const objectStorage = remoteStorage();
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    const prefix = `file-snapshots/${snapshot.snapshotId}`;
    const manifestKey = `${prefix}/snapshot-manifest.json`;
    const existingManifest = Buffer.from("pre-existing remote manifest");
    objectStorage.objects.set(manifestKey, existingManifest);
    await assert.rejects(
      f.service.uploadSnapshot({ objectStorage, directoryPath: snapshot.directoryPath }),
      /Remote object read-after-write verification failed/
    );
    assert.deepEqual(objectStorage.objects.get(manifestKey), existingManifest);
    assert.equal(objectStorage.objects.has(`${prefix}/${f.storedName}`), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("restores remote file payloads only when paired metadata backup matches", async () => {
  const f = fixture();
  const objectStorage = remoteStorage();
  const parent = join(f.root, "remote-restore-targets");
  const destinationStoragePath = join(parent, "restored-files");
  mkdirSync(parent);
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await f.service.uploadSnapshot({
      objectStorage,
      directoryPath: snapshot.directoryPath,
      databaseBackupKey: "database/file-metadata/backup.sqlite"
    });
    // Simulate recovery after the local file-content snapshot has been lost.
    rmSync(snapshot.directoryPath, { recursive: true, force: true });
    const restored = await f.service.restoreRemoteSnapshot({
      objectStorage,
      snapshotId: snapshot.snapshotId,
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      destinationStoragePath
    });
    assert.equal(restored.success, true);
    assert.deepEqual(readFileSync(join(destinationStoragePath, f.storedName)), f.payload);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("cleans partially uploaded remote snapshot objects after a readback failure", async () => {
  const f = fixture();
  const storage = remoteStorage();
  const originalGet = storage.getObject.bind(storage);
  let calls = 0;
  storage.getObject = async args => {
    calls += 1;
    const result = await originalGet(args);
    if (calls === 1 && result) return { ...result, body: Buffer.from("corrupt") };
    return result;
  };
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await assert.rejects(f.service.uploadSnapshot({
      objectStorage: storage,
      directoryPath: snapshot.directoryPath
    }), /read-after-write verification failed/);
    assert.equal(storage.objects.size, 0);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("prunes local and remote snapshots only when they are not retained", async () => {
  const f = fixture();
  const objectStorage = remoteStorage();
  try {
    const first = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await f.service.uploadSnapshot({ objectStorage, directoryPath: first.directoryPath });
    const second = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await f.service.uploadSnapshot({ objectStorage, directoryPath: second.directoryPath });
    const local = f.service.pruneSnapshots({ retainedSnapshotIds: [second.snapshotId] });
    const remote = await f.service.pruneRemoteSnapshots({ objectStorage, retainedSnapshotIds: [second.snapshotId] });
    assert.equal(local.removed, 1);
    assert.ok(remote.removed >= 2);
    assert.equal(existsSync(first.directoryPath), false);
    assert.equal(existsSync(second.directoryPath), true);
    assert.equal((await f.service.verifyRemoteSnapshot({ objectStorage, snapshotId: second.snapshotId })).valid, true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});


test("remote retention consumes complete paginated Tigris listings before deleting expired snapshots", async () => {
  const f = fixture();
  const storage = remoteStorage();
  try {
    const retained = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await f.service.uploadSnapshot({ objectStorage: storage, directoryPath: retained.directoryPath });
    const expired = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    await f.service.uploadSnapshot({ objectStorage: storage, directoryPath: expired.directoryPath });
    let allPagesRead = false;
    storage.listObjects = async () => ({
      objects: [],
      isTruncated: true,
      nextContinuationToken: "page-2"
    });
    storage.listAllObjects = async ({ prefix, maxObjects }) => {
      assert.equal(prefix, "file-snapshots");
      assert.equal(maxObjects, 10000);
      allPagesRead = true;
      return [...storage.objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, body]) => ({ key, size: body.length }));
    };
    const result = await f.service.pruneRemoteSnapshots({
      objectStorage: storage,
      retainedSnapshotIds: [retained.snapshotId]
    });
    assert.equal(allPagesRead, true);
    assert.ok(result.removed >= 2);
    assert.equal((await f.service.verifyRemoteSnapshot({
      objectStorage: storage,
      snapshotId: retained.snapshotId
    })).valid, true);
    assert.equal((await f.service.verifyRemoteSnapshot({
      objectStorage: storage,
      snapshotId: expired.snapshotId
    })).valid, false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("remote retention validates every listed object before deleting any expired snapshot", async () => {
  const f = fixture();
  const storage = remoteStorage();
  const deleted = [];
  const originalDelete = storage.deleteObject.bind(storage);
  storage.deleteObject = async input => {
    deleted.push(input.key);
    return originalDelete(input);
  };
  storage.listAllObjects = async () => [
    { key: `file-snapshots/${randomUUID()}/stored-file.bin` },
    null
  ];
  try {
    await assert.rejects(
      f.service.pruneRemoteSnapshots({ objectStorage: storage, retainedSnapshotIds: [] }),
      /invalid object key/
    );
    assert.deepEqual(deleted, [],
      "retention must reject a malformed listing before deleting any object");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects remote file manifests with non-string or invalid creation timestamps", async () => {
  const f = fixture();
  const objectStorage = remoteStorage();
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    const remote = await f.service.uploadSnapshot({
      objectStorage, directoryPath: snapshot.directoryPath
    });
    const original = JSON.parse(
      (await objectStorage.getObject({ key: remote.manifestKey })).body.toString("utf8")
    );
    for (const createdAt of [0, null, "not-a-date"]) {
      objectStorage.objects.set(remote.manifestKey, Buffer.from(JSON.stringify({
        ...original, createdAt
      })));
      await assert.rejects(
        f.service.verifyRemoteSnapshot({
          objectStorage, snapshotId: snapshot.snapshotId
        }),
        /Remote file snapshot manifest is invalid/
      );
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});


test("verifies remote snapshots from downloaded bytes rather than provider-specific HEAD checksum fields", async () => {
  const f = fixture();
  const objectStorage = remoteStorage();
  try {
    const snapshot = await f.service.createSnapshot({
      databaseBackupPath: f.databaseBackupPath,
      databaseBackupSha256: f.databaseBackupSha256,
      snapshotId: randomUUID()
    });
    const uploaded = await f.service.uploadSnapshot({
      objectStorage, directoryPath: snapshot.directoryPath
    });
    objectStorage.headObject = async () => ({
      exists: true,
      key: "provider-specific-head",
      etag: '"opaque-etag-only"'
    });
    const verified = await f.service.verifyRemoteSnapshot({
      objectStorage, snapshotId: snapshot.snapshotId,
      databaseBackupSha256: f.databaseBackupSha256
    });
    assert.equal(verified.valid, true);
    assert.equal(uploaded.verified, true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
