
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryAuthorizationRevocationStorage
} from "../../src/storage/database-restore-recovery-authorization-revocation-storage.js";

test("persists and retrieves a revocation", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-revocation-"));
  const filePath = join(directory, "revocations.sqlite");

  try {
    const storage =
      new DatabaseRestoreRecoveryAuthorizationRevocationStorage({
        filePath
      });

    const record = {
      revoked: true,
      revokedAt: Date.now(),
      operatorReference: "security-test",
      reason: "Test revocation"
    };

    storage.put("authorization-1", record);

    assert.deepEqual(storage.get("authorization-1"), record);
    storage.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("returns null for an unknown authorization", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-revocation-"));

  try {
    const storage =
      new DatabaseRestoreRecoveryAuthorizationRevocationStorage({
        filePath: join(directory, "revocations.sqlite")
      });

    assert.equal(storage.get("unknown"), null);
    storage.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects invalid revocation records", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-revocation-"));

  try {
    const storage =
      new DatabaseRestoreRecoveryAuthorizationRevocationStorage({
        filePath: join(directory, "revocations.sqlite")
      });

    assert.throws(
      () => storage.put("authorization-1", { revoked: false }),
      /must be revoked/
    );

    storage.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects operations after close", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-revocation-"));

  try {
    const storage =
      new DatabaseRestoreRecoveryAuthorizationRevocationStorage({
        filePath: join(directory, "revocations.sqlite")
      });

    storage.close();

    assert.throws(() => storage.get("authorization-1"), /closed/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
