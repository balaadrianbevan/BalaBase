/*
 * BALABASE DATABASE BACKUP HEALTH STORE TESTS
 * Version: 1.0.0
 *
 * Tests persistent snapshots, history limits,
 * validation and recovery after reopening.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseBackupHealthStore
} from "./database-backup-health-store.js";

let temporaryDirectory;
let filePath;

function createSnapshot(
  status = "healthy",
  checkedAt = "2026-12-19T10:00:00.000Z"
) {
  return {
    status,
    checkedAt,
    backupCount: 1,
    verifiedCount: 1,
    failedCount: 0,
    checks: [
      {
        backupId: "backup-1",
        status: "healthy"
      }
    ]
  };
}

function createStore(maxEntries = 100) {
  return new DatabaseBackupHealthStore({
    filePath,
    maxEntries
  });
}

test.beforeEach(() => {
  temporaryDirectory = mkdtempSync(
    join(tmpdir(), "balabase-health-store-")
  );

  filePath = join(
    temporaryDirectory,
    "health-history.json"
  );
});

test.afterEach(() => {
  rmSync(
    temporaryDirectory,
    {
      recursive: true,
      force: true
    }
  );
});

test(
  "stores and retrieves a health snapshot",
  () => {
    const store = createStore();

    const record = store.append(
      createSnapshot()
    );

    assert.ok(record.id);
    assert.equal(record.status, "healthy");
    assert.equal(store.list().length, 1);
    assert.equal(store.latest().id, record.id);
  }
);

test(
  "persists snapshots after reopening",
  () => {
    createStore().append(
      createSnapshot()
    );

    const reopened = createStore();

    assert.equal(reopened.list().length, 1);
    assert.equal(
      reopened.latest().status,
      "healthy"
    );
  }
);

test(
  "limits the number of retained snapshots",
  () => {
    const store = createStore(2);

    store.append(
      createSnapshot(
        "healthy",
        "2026-12-17T10:00:00.000Z"
      )
    );

    store.append(
      createSnapshot(
        "degraded",
        "2026-12-18T10:00:00.000Z"
      )
    );

    store.append(
      createSnapshot(
        "critical",
        "2026-12-19T10:00:00.000Z"
      )
    );

    assert.equal(store.list().length, 2);
    assert.equal(store.latest().status, "critical");
  }
);

test(
  "rejects an invalid health status",
  () => {
    assert.throws(
      () => createStore().append(
        createSnapshot("unknown")
      ),
      /status/
    );
  }
);

test(
  "rejects inconsistent snapshot counters",
  () => {
    const snapshot = createSnapshot();

    snapshot.verifiedCount = 0;

    assert.throws(
      () => createStore().append(snapshot),
      /totals/
    );
  }
);

test(
  "rejects invalid history limits",
  () => {
    assert.throws(
      () => createStore(0),
      /maxEntries/
    );
  }
);

test(
  "returns null when no history exists",
  () => {
    assert.equal(
      createStore().latest(),
      null
    );
  }
);
