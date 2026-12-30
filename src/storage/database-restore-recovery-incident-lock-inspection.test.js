
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  DatabaseRestoreRecoveryIncidentLock
} from "./database-restore-recovery-incident-lock.js/database-restore-recovery-incident-lock.js";

test("rejects malformed lock JSON", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-lock-")
  );

  try {
    const filePath = join(directory, "incident.lock");

    writeFileSync(filePath, "{invalid", "utf8");

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath
    });

    assert.throws(
      () => lock.inspect(),
      /unreadable or invalid/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects invalid lock structures", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-lock-")
  );

  try {
    const filePath = join(directory, "incident.lock");

    writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        token: "",
        pid: -1,
        createdAt: "invalid"
      }),
      "utf8"
    );

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath
    });

    assert.throws(
      () => lock.inspect(),
      /invalid structure/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("reports a missing lock without treating it as stale", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-lock-")
  );

  try {
    const result =
      DatabaseRestoreRecoveryIncidentLock.assessStaleLock(
        join(directory, "missing.lock")
      );

    assert.equal(result.exists, false);
    assert.equal(result.stale, false);
    assert.equal(result.reason, "no-lock");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
