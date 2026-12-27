/*
 * BALABASE MANIFEST VERIFIED RESTORE CONTRACT TESTS
 * Version: 1.0.0
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  validateManifestVerifiedRestoreOptions
} from "./database-manifest-verified-restore-contract.js";

test(
  "accepts valid restoration options",
  () => {
    const result =
      validateManifestVerifiedRestoreOptions({
        backupId: "backup-123",
        destinationPath: "./data/restored.sqlite",
        confirmOfflineRestore: true
      });

    assert.deepEqual(result, {
      backupId: "backup-123",
      destinationPath: "./data/restored.sqlite",
      confirmOfflineRestore: true,
      overwrite: false
    });
  }
);

test(
  "rejects missing backup IDs",
  () => {
    assert.throws(
      () =>
        validateManifestVerifiedRestoreOptions({
          destinationPath: "./restored.sqlite",
          confirmOfflineRestore: true
        }),
      /backup ID/
    );
  }
);

test(
  "rejects missing destination paths",
  () => {
    assert.throws(
      () =>
        validateManifestVerifiedRestoreOptions({
          backupId: "backup-123",
          confirmOfflineRestore: true
        }),
      /destination path/
    );
  }
);

test(
  "requires offline confirmation",
  () => {
    assert.throws(
      () =>
        validateManifestVerifiedRestoreOptions({
          backupId: "backup-123",
          destinationPath: "./restored.sqlite"
        }),
      /Offline restoration confirmation/
    );
  }
);

test(
  "rejects invalid overwrite values",
  () => {
    assert.throws(
      () =>
        validateManifestVerifiedRestoreOptions({
          backupId: "backup-123",
          destinationPath: "./restored.sqlite",
          confirmOfflineRestore: true,
          overwrite: "yes"
        }),
      /Overwrite must be a boolean/
    );
  }
);

test(
  "rejects non-object options",
  () => {
    assert.throws(
      () =>
        validateManifestVerifiedRestoreOptions(null),
      /object/
    );
  }
);
