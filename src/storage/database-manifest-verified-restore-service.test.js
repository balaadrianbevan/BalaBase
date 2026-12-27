/*
 * BALABASE MANIFEST VERIFIED RESTORE SERVICE TESTS
 * Version: 1.0.0
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DatabaseManifestVerifiedRestoreService
} from "./database-manifest-verified-restore-service.js";

const validEntry = {
  id: "backup-123",
  backupPath: "/tmp/backup.sqlite",
  sha256: "a".repeat(64)
};

function createManifest(overrides = {}) {
  return {
    listBackups() {
      return overrides.entries ?? [validEntry];
    },

    async verifyEntry(id) {
      if (overrides.verificationError) {
        throw overrides.verificationError;
      }

      return {
        id,
        backupPath: validEntry.backupPath,
        recordedSHA256: validEntry.sha256,
        sha256: validEntry.sha256,
        valid: true,
        hashMatches: true,
        ...(overrides.verification ?? {})
      };
    }
  };
}

function createRestoreService() {
  const calls = [];

  return {
    calls,

    async restoreDatabase(options) {
      calls.push(options);

      return {
        success: true,
        restoredPath: options.destinationPath,
        sha256: options.expectedSHA256
      };
    }
  };
}

test(
  "requires a valid manifest",
  () => {
    assert.throws(
      () =>
        new DatabaseManifestVerifiedRestoreService({
          manifest: null
        }),
      /manifest/
    );
  }
);

test(
  "requires a valid restore service",
  () => {
    assert.throws(
      () =>
        new DatabaseManifestVerifiedRestoreService({
          manifest: createManifest(),
          restoreService: {}
        }),
      /restore service/
    );
  }
);

test(
  "restores a verified manifest backup",
  async () => {
    const restoreService = createRestoreService();

    const service =
      new DatabaseManifestVerifiedRestoreService({
        manifest: createManifest(),
        restoreService
      });

    const result = await service.restoreDatabase({
      backupId: validEntry.id,
      destinationPath: "/tmp/restored.sqlite",
      confirmOfflineRestore: true
    });

    assert.equal(result.success, true);
    assert.equal(result.manifestVerified, true);
    assert.equal(result.backupId, validEntry.id);

    assert.equal(
      restoreService.calls.length,
      1
    );

    assert.equal(
      restoreService.calls[0].expectedSHA256,
      validEntry.sha256
    );
  }
);

test(
  "rejects a missing manifest entry",
  async () => {
    const service =
      new DatabaseManifestVerifiedRestoreService({
        manifest: createManifest({
          entries: []
        }),
        restoreService: createRestoreService()
      });

    await assert.rejects(
      () =>
        service.restoreDatabase({
          backupId: "missing-backup",
          destinationPath: "/tmp/restored.sqlite",
          confirmOfflineRestore: true
        }),
      /not found/
    );
  }
);

test(
  "rejects a failed manifest verification",
  async () => {
    const restoreService = createRestoreService();

    const service =
      new DatabaseManifestVerifiedRestoreService({
        manifest: createManifest({
          verification: {
            valid: false,
            hashMatches: false
          }
        }),
        restoreService
      });

    await assert.rejects(
      () =>
        service.restoreDatabase({
          backupId: validEntry.id,
          destinationPath: "/tmp/restored.sqlite",
          confirmOfflineRestore: true
        }),
      /verification failed/
    );

    assert.equal(
      restoreService.calls.length,
      0
    );
  }
);

test(
  "rejects a changed manifest fingerprint",
  async () => {
    const service =
      new DatabaseManifestVerifiedRestoreService({
        manifest: createManifest({
          verification: {
            sha256: "b".repeat(64)
          }
        }),
        restoreService: createRestoreService()
      });

    await assert.rejects(
      () =>
        service.restoreDatabase({
          backupId: validEntry.id,
          destinationPath: "/tmp/restored.sqlite",
          confirmOfflineRestore: true
        }),
      /verification failed/
    );
  }
);

test(
  "rejects restoration without offline confirmation",
  async () => {
    const service =
      new DatabaseManifestVerifiedRestoreService({
        manifest: createManifest(),
        restoreService: createRestoreService()
      });

    await assert.rejects(
      () =>
        service.restoreDatabase({
          backupId: validEntry.id,
          destinationPath: "/tmp/restored.sqlite"
        }),
      /Offline restoration confirmation/
    );
  }
);
