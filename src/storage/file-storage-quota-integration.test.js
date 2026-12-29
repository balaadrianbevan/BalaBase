
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { BalaBaseFileStorage } from "./file-storage.js";
import { BalaBaseFileStorageQuota } from "./file-storage-quota.js";
import { SQLiteFileObjectCleanupWorker } from "./sqlite-file-object-cleanup-worker.js";

import {
  createQuotaEnforcedFileStorage,
  FileStorageQuotaIntegrationError
} from "./file-storage-quota-integration.js";

function createFixture() {
  const calls = [];

  const file = {
    id: "file-1",
    ownerId: "owner-1",
    projectId: "project-1",
    name: "document.txt",
    size: 1000
  };

  const fileStorage = {
    async upload(input) {
      calls.push(["upload", input.data.length]);

      return {
        ...file,
        size: input.data.length
      };
    },

    getFile() {
      calls.push(["getFile"]);
      return { ...file };
    },

    async deleteFile() {
      calls.push(["deleteFile"]);
      return { success: true };
    },

    listFiles() {
      return [file];
    }
  };

  const quota = {
    async reserveUpload(input) {
      calls.push(["reserveUpload", input.size]);

      return {
        reservationId: "reservation-1"
      };
    },

    async commitUpload(id) {
      calls.push(["commitUpload", id]);
      return { success: true };
    },

    async cancelUpload(id) {
      calls.push(["cancelUpload", id]);
      return { success: true };
    },

    async releaseStorage(input) {
      calls.push(["releaseStorage", input.size]);
      return { success: true };
    }
  };

  return {
    calls,
    file,
    fileStorage,
    quota,
    storage: createQuotaEnforcedFileStorage({
      fileStorage,
      quota
    })
  };
}

test("reserves quota before uploading a file", async () => {
  const fixture = createFixture();

  await fixture.storage.upload({
    ownerId: "owner-1",
    projectId: "project-1",
    filename: "document.txt",
    data: Buffer.alloc(1000)
  });

  assert.deepEqual(
    fixture.calls.map(call => call[0]),
    [
      "reserveUpload",
      "upload",
      "commitUpload"
    ]
  );
});

test("commits the reservation after successful upload", async () => {
  const fixture = createFixture();

  await fixture.storage.upload({
    ownerId: "owner-1",
    projectId: "project-1",
    filename: "document.txt",
    data: Buffer.alloc(500)
  });

  assert.ok(
    fixture.calls.some(
      call => call[0] === "commitUpload"
    )
  );
});

test("cancels reservation when file upload fails", async () => {
  const fixture = createFixture();

  fixture.fileStorage.upload = async () => {
    throw new Error("Disk unavailable");
  };

  await assert.rejects(
    fixture.storage.upload({
      ownerId: "owner-1",
      projectId: "project-1",
      filename: "document.txt",
      data: Buffer.alloc(500)
    }),
    error =>
      error.code === "UPLOAD_FINALIZATION_FAILED"
  );

  assert.ok(
    fixture.calls.some(
      call => call[0] === "cancelUpload"
    )
  );
});

test("rejects uploads when quota reservation fails", async () => {
  const fixture = createFixture();

  fixture.quota.reserveUpload = async () => {
    const error = new Error("Storage quota exceeded.");
    error.code = "QUOTA_EXCEEDED";
    throw error;
  };

  await assert.rejects(
    fixture.storage.upload({
      ownerId: "owner-1",
      projectId: "project-1",
      filename: "document.txt",
      data: Buffer.alloc(500)
    }),
    error =>
      error instanceof FileStorageQuotaIntegrationError &&
      error.status === 507
  );
});

test("releases storage after successful deletion", async () => {
  const fixture = createFixture();

  const result = await fixture.storage.deleteFile(
    "owner-1",
    "project-1",
    "file-1"
  );

  assert.equal(result.success, true);

  assert.ok(
    fixture.calls.some(
      call =>
        call[0] === "releaseStorage" &&
        call[1] === 1000
    )
  );
});

test("does not release storage when deletion fails", async () => {
  const fixture = createFixture();

  fixture.fileStorage.deleteFile = async () => ({
    success: false
  });

  const result = await fixture.storage.deleteFile(
    "owner-1",
    "project-1",
    "missing-file"
  );

  assert.equal(result.success, false);

  assert.equal(
    fixture.calls.some(
      call => call[0] === "releaseStorage"
    ),
    false
  );
});

test("preserves other file storage methods", () => {
  const fixture = createFixture();

  assert.deepEqual(
    fixture.storage.listFiles(
      "owner-1",
      "project-1"
    ),
    [fixture.file]
  );
});

test("upload rollback cancels the reservation before queueing deletion without a quota release", async () => {
  const fixture = createFixture();
  fixture.quota.commitUpload = async id => {
    fixture.calls.push(["commitUpload", id]);
    throw new Error("Quota commit failed.");
  };
  fixture.fileStorage.deleteFile = async (...args) => {
    fixture.calls.push(["deleteFile", args[3]]);
    return { success: true, cleanupQueued: true };
  };

  await assert.rejects(
    fixture.storage.upload({
      ownerId: "owner-1",
      projectId: "project-1",
      filename: "document.txt",
      data: Buffer.alloc(500)
    }),
    error => error.code === "UPLOAD_FINALIZATION_FAILED"
  );

  const cancelIndex = fixture.calls.findIndex(call => call[0] === "cancelUpload");
  const deleteIndex = fixture.calls.findIndex(call => call[0] === "deleteFile");
  assert.ok(cancelIndex >= 0 && deleteIndex > cancelIndex);
  assert.deepEqual(fixture.calls[deleteIndex][1], { reservationId: "reservation-1", releaseQuota: false });
});


function createAtomicSqliteFixture() {
  const directory = mkdtempSync(join(tmpdir(), "balabase-atomic-file-ledger-"));
  const objects = new Map();
  const contentStore = {
    async putObject({ storedName, body }) {
      const bytes = Buffer.from(body);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      objects.set(storedName, bytes);
      return { key: "files/" + storedName, sha256, sizeBytes: bytes.length };
    },
    async getObject({ storedName }) {
      const body = objects.get(storedName);
      if (!body) throw Object.assign(new Error("Object not found"), { statusCode: 404 });
      return { body: Buffer.from(body), sha256: createHash("sha256").update(body).digest("hex") };
    },
    async deleteObject({ storedName }) {
      objects.delete(storedName);
      return { success: true };
    }
  };
  const fileStorage = new BalaBaseFileStorage({
    databasePath: join(directory, "files.sqlite"),
    storagePath: join(directory, "local-files"),
    contentStore
  });
  const quota = new BalaBaseFileStorageQuota({
    database: fileStorage.database,
    databasePath: join(directory, "files.sqlite")
  });
  const worker = new SQLiteFileObjectCleanupWorker({
    database: fileStorage.database,
    deleteStoredObject: storedName => fileStorage.deleteStoredObject(storedName),
    pollIntervalMs: 1000,
    leaseMs: 5000,
    batchSize: 5
  });
  const storage = createQuotaEnforcedFileStorage({ fileStorage, quota });
  return { directory, objects, fileStorage, quota, worker, storage };
}

test("commits file metadata, quota usage, content hash, and write ledger in one SQLite transaction", async () => {
  const fixture = createAtomicSqliteFixture();
  try {
    const data = Buffer.from("BalaBase durable file transaction");
    const uploaded = await fixture.storage.upload({
      ownerId: "owner-atomic",
      projectId: "project-atomic",
      filename: "atomic.txt",
      contentType: "text/plain",
      data
    });
    const metadata = fixture.fileStorage.database.prepare(
      "SELECT id, stored_name, content_sha256 FROM stored_files WHERE id = ?"
    ).get(uploaded.id);
    const usage = fixture.quota.getUsage("owner-atomic", "project-atomic");
    const operation = fixture.fileStorage.database.prepare(
      "SELECT operation_type, status, content_sha256 FROM file_storage_operations WHERE file_id = ?"
    ).get(uploaded.id);

    assert.ok(metadata);
    assert.equal(metadata.content_sha256, createHash("sha256").update(data).digest("hex"));
    assert.equal(usage.usedBytes, data.length);
    assert.equal(usage.usedFiles, 1);
    assert.equal(operation.operation_type, "upload");
    assert.equal(operation.status, "committed");
    assert.equal(operation.content_sha256, metadata.content_sha256);
    assert.equal(fixture.objects.has(metadata.stored_name), true);

    const deleted = await fixture.storage.deleteFile(
      "owner-atomic", "project-atomic", uploaded.id
    );
    assert.equal(deleted.success, true);
    assert.equal(deleted.cleanupQueued, true);
    assert.equal(fixture.fileStorage.database.prepare(
      "SELECT COUNT(*) AS count FROM stored_files WHERE id = ?"
    ).get(uploaded.id).count, 0);
    assert.equal(fixture.quota.getUsage("owner-atomic", "project-atomic").usedBytes, 0);
    assert.equal(fixture.objects.has(metadata.stored_name), true);

    const outbox = fixture.fileStorage.database.prepare(
      "SELECT status FROM file_object_cleanup_outbox WHERE operation_id = ?"
    ).get(deleted.operationId);
    assert.equal(outbox.status, "pending");

    const drained = await fixture.worker.processBatch();
    assert.deepEqual(drained, { processed: 1, completed: 1, retried: 0 });
    assert.equal(fixture.objects.has(metadata.stored_name), false);
    assert.equal(fixture.fileStorage.database.prepare(
      "SELECT status FROM file_object_cleanup_outbox WHERE operation_id = ?"
    ).get(deleted.operationId).status, "completed");
    assert.equal(fixture.fileStorage.database.prepare(
      "SELECT status FROM file_storage_operations WHERE operation_id = ?"
    ).get(deleted.operationId).status, "deleted");
  } finally {
    fixture.worker.close();
    fixture.quota.close();
    fixture.fileStorage.close();
    rmSync(fixture.directory, { recursive: true, force: true });
  }
});

test("rolls back metadata and quota together when atomic upload finalization fails", async () => {
  const fixture = createAtomicSqliteFixture();
  try {
    fixture.fileStorage.database.exec(`
      CREATE TRIGGER force_file_quota_commit_failure
      BEFORE UPDATE OF used_bytes ON project_file_usage
      WHEN NEW.used_bytes > OLD.used_bytes
      BEGIN
        SELECT RAISE(ABORT, 'forced quota commit failure');
      END;
    `);

    await assert.rejects(
      fixture.storage.upload({
        ownerId: "owner-rollback",
        projectId: "project-rollback",
        filename: "rollback.txt",
        contentType: "text/plain",
        data: Buffer.from("must not become visible")
      }),
      error => error.code === "UPLOAD_FINALIZATION_FAILED"
    );

    assert.equal(fixture.fileStorage.database.prepare(
      "SELECT COUNT(*) AS count FROM stored_files"
    ).get().count, 0);
    const usage = fixture.quota.getUsage("owner-rollback", "project-rollback");
    assert.equal(usage.usedBytes, 0);
    assert.equal(usage.usedFiles, 0);
    assert.equal(usage.reservedBytes, 0);
    assert.equal(usage.reservedFiles, 0);
    assert.equal(fixture.fileStorage.database.prepare(
      "SELECT COUNT(*) AS count FROM file_object_cleanup_outbox WHERE status = 'pending'"
    ).get().count, 1);

    const drained = await fixture.worker.processBatch();
    assert.equal(drained.completed, 1);
    assert.equal(fixture.objects.size, 0);
  } finally {
    fixture.worker.close();
    fixture.quota.close();
    fixture.fileStorage.close();
    rmSync(fixture.directory, { recursive: true, force: true });
  }
});
