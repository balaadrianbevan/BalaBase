/*
 * BALABASE MANIFEST VERIFIED RESTORE INTEGRATION TESTS
 * Version: 1.0.0
 *
 * Tests real manifest-bound SQLite restoration.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseBackupManifest
} from "./database-backup-manifest.js";

import {
  DatabaseManifestVerifiedRestoreService
} from "./database-manifest-verified-restore-service.js";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

import {
  createVerifiedRestoreBackup
} from "./database-manifest-verified-restore-test-helpers.js";

function createTestEnvironment() {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-manifest-restore-")
  );

  const manifest = new DatabaseBackupManifest({
    manifestPath: join(
      directory,
      "backup-manifest.json"
    )
  });

  const service =
    new DatabaseManifestVerifiedRestoreService({
      manifest
    });

  return {
    directory,
    manifest,
    service
  };
}

async function recordBackup(environment) {
  const backupPath = createVerifiedRestoreBackup(
    environment.directory
  );

  const entry = await environment.manifest.recordBackup({
    backupPath
  });

  return {
    backupPath,
    entry
  };
}

test(
  "restores a valid manifest-verified SQLite backup",
  async () => {
    const environment = createTestEnvironment();

    try {
      const { entry } = await recordBackup(environment);

      const destinationPath = join(
        environment.directory,
        "restored.sqlite"
      );

      const result = await environment.service.restoreDatabase({
        backupId: entry.id,
        destinationPath,
        confirmOfflineRestore: true
      });

      assert.equal(result.success, true);
      assert.equal(result.manifestVerified, true);
      assert.equal(result.backupId, entry.id);
      assert.equal(result.sha256, entry.sha256);

      const verification =
        await verifySQLiteBackup(destinationPath);

      assert.equal(verification.valid, true);
      assert.equal(
        verification.sha256,
        entry.sha256
      );
    } finally {
      rmSync(environment.directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "rejects backups that are not recorded in the manifest",
  async () => {
    const environment = createTestEnvironment();

    try {
      const destinationPath = join(
        environment.directory,
        "restored.sqlite"
      );

      await assert.rejects(
        () =>
          environment.service.restoreDatabase({
            backupId: "unrecorded-backup",
            destinationPath,
            confirmOfflineRestore: true
          }),
        /not found/
      );
    } finally {
      rmSync(environment.directory, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  "rejects a backup modified after manifest recording",
  async () => {
    const environment = createTestEnvironment();

    try {
      const { backupPath, entry } =
        await recordBackup(environment);

      writeFileSync(
        backupPath,
        "modified backup contents"
      );

      const destinationPath = join(
        environment.directory,
        "tampered-restored.sqlite"
      );

      await assert.rejects(
        () =>
          environment.service.restoreDatabase({
            backupId: entry.id,
            destinationPath,
            confirmOfflineRestore: true
          })
      );
    } finally {
      rmSync(environment.directory, {
        recursive: true,
        force: true
      });
    }
  }
);
