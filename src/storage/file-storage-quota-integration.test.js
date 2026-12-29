
import test from "node:test";
import assert from "node:assert/strict";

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

test("upload rollback queues reservation-aware deletion without releasing quota early", async () => {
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

  const deleteIndex = fixture.calls.findIndex(call => call[0] === "deleteFile");
  assert.ok(deleteIndex >= 0);
  assert.equal(
    fixture.calls.filter(call => call[0] === "deleteFile").length,
    1
  );
  assert.deepEqual(fixture.calls[deleteIndex][1], {
    reservationId: "reservation-1",
    releaseQuota: false
  });
  assert.equal(
    fixture.calls.some(call => call[0] === "cancelUpload"),
    false
  );
  assert.equal(
    fixture.calls.some(call => call[0] === "releaseStorage"),
    false
  );
});
