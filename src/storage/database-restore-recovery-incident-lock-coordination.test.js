
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js/database-restore-recovery-incident-lock.js";

test("independent instances cannot simultaneously own one lock path", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-coordination-")
  );

  try {
    const filePath = join(directory, "shared.lock");

    const locks = Array.from(
      { length: 8 },
      () => new DatabaseRestoreRecoveryIncidentLock({
        filePath
      })
    );

    const results = locks.map(lock => lock.acquire());

    assert.equal(
      results.filter(result => result.acquired).length,
      1
    );

    for (let index = 0; index < locks.length; index += 1) {
      if (results[index].acquired) {
        assert.equal(locks[index].release().released, true);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects stale assessment thresholds below zero", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-coordination-")
  );

  try {
    assert.throws(
      () => DatabaseRestoreRecoveryIncidentLock.assessStaleLock(
        join(directory, "missing.lock"),
        { minimumAgeMs: -1 }
      ),
      /minimumAgeMs/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
