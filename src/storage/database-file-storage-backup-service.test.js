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

    // A snapshot ID is immutable: a different paired database key must not
    // overwrite the already-published manifest or its restore relationship.
    await assert.rejects(f.service.uploadSnapshot({
      objectStorage,
      directoryPath: snapshot.directoryPath,
      databaseBackupKey: "balabase/database-backups/file-metadata/backup.sqlite"
    }), /read-after-write verification failed/);

    // Repeating the exact same upload is idempotent and preserves the manifest.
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
