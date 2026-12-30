
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js/database-restore-recovery-incident-lock.js";

test("does not delete a replacement lock during release", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-lock-replacement-")
  );

  try {
    const filePath = join(directory, "incident.lock");

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath
    });

    assert.equal(lock.acquire().acquired, true);

    unlinkSync(filePath);

    const replacement = {
      version: 1,
      token: "replacement-owner",
      pid: process.pid,
      createdAt: Date.now()
    };

    writeFileSync(
      filePath,
      JSON.stringify(replacement),
      "utf8"
    );

    const result = lock.release();

    assert.equal(result.released, false);
    assert.equal(result.reason, "ownership-mismatch");

    const inspection = new DatabaseRestoreRecoveryIncidentLock({
      filePath
    }).inspect();

    assert.equal(inspection.exists, true);
    assert.equal(
      inspection.lock.token,
      "replacement-owner"
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
