/*
 * BALABASE STAGE 17 OPERATION JOURNAL TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtemp,
  rm
} from "node:fs/promises";

import {
  tmpdir
} from "node:os";

import {
  join
} from "node:path";

import {
  Stage17AuthorizationOperationJournal
} from "../../src/storage/stage-17-authorization-operation-journal.js";

test("journal persists operation records", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "balabase-stage17-")
  );

  try {
    const journal = new Stage17AuthorizationOperationJournal({
      filePath: join(directory, "operations.jsonl")
    });

    await journal.append({
      operationId: "operation-1",
      authorizationId: "auth-1",
      destinationPath: "/tmp/database.sqlite",
      state: "started",
      timestamp: 1000
    });

    const records = await journal.list();

    assert.equal(records.length, 1);
    assert.equal(records[0].state, "started");
  } finally {
    await rm(directory, {
      recursive: true,
      force: true
    });
  }
});

test("journal identifies interrupted operations", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "balabase-stage17-")
  );

  try {
    const journal = new Stage17AuthorizationOperationJournal({
      filePath: join(directory, "operations.jsonl")
    });

    await journal.append({
      operationId: "operation-1",
      authorizationId: "auth-1",
      destinationPath: "/tmp/database.sqlite",
      state: "started"
    });

    const incomplete =
      await journal.getIncompleteOperations();

    assert.equal(incomplete.length, 1);
    assert.equal(incomplete[0].operationId, "operation-1");
  } finally {
    await rm(directory, {
      recursive: true,
      force: true
    });
  }
});

test("journal removes completed operations from incomplete results", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "balabase-stage17-")
  );

  try {
    const journal = new Stage17AuthorizationOperationJournal({
      filePath: join(directory, "operations.jsonl")
    });

    const base = {
      operationId: "operation-1",
      authorizationId: "auth-1",
      destinationPath: "/tmp/database.sqlite"
    };

    await journal.append({
      ...base,
      state: "started"
    });

    await journal.append({
      ...base,
      state: "succeeded"
    });

    const incomplete =
      await journal.getIncompleteOperations();

    assert.equal(incomplete.length, 0);
  } finally {
    await rm(directory, {
      recursive: true,
      force: true
    });
  }
});

test("journal rejects invalid state", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "balabase-stage17-")
  );

  try {
    const journal = new Stage17AuthorizationOperationJournal({
      filePath: join(directory, "operations.jsonl")
    });

    await assert.rejects(
      journal.append({
        operationId: "operation-1",
        authorizationId: "auth-1",
        destinationPath: "/tmp/database.sqlite",
        state: "unknown"
      }),
      /Invalid journal state/
    );
  } finally {
    await rm(directory, {
      recursive: true,
      force: true
    });
  }
});
