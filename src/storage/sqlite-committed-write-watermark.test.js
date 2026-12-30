import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";
import { SQLiteStorageAdapter } from "./sqlite-adapter.js";

test("watermark starts at zero and advances monotonically", () => {
  const database = new DatabaseSync(":memory:");
  try {
    const watermark = new SQLiteCommittedWriteWatermark(database);
    assert.deepEqual(watermark.read(), { sequence: 0, lastTransactionId: null, committedAt: null });
    database.exec("BEGIN IMMEDIATE");
    const first = watermark.recordCommittedWrite({ transactionId: "tx-1" });
    database.exec("COMMIT");
    assert.equal(first.sequence, 1);
    database.exec("BEGIN IMMEDIATE");
    const second = watermark.recordCommittedWrite({ transactionId: "tx-2" });
    database.exec("COMMIT");
    assert.equal(second.sequence, 2);
    assert.equal(watermark.read().lastTransactionId, "tx-2");
  } finally {
    database.close();
  }
});

test("watermark advances and rolls back with the application transaction", () => {
  const database = new DatabaseSync(":memory:");
  try {
    const watermark = new SQLiteCommittedWriteWatermark(database);
    database.exec("BEGIN IMMEDIATE");
    watermark.recordCommittedWrite({ transactionId: "committed" });
    database.exec("COMMIT");
    database.exec("BEGIN IMMEDIATE");
    watermark.recordCommittedWrite({ transactionId: "rolled-back" });
    database.exec("ROLLBACK");
    assert.equal(watermark.read().sequence, 1);
    assert.equal(watermark.read().lastTransactionId, "committed");
  } finally {
    database.close();
  }
});

test("rejects invalid identifiers and clocks", () => {
  const database = new DatabaseSync(":memory:");
  try {
    const watermark = new SQLiteCommittedWriteWatermark(database);
    assert.throws(() => watermark.recordCommittedWrite({ transactionId: "" }), /transaction ID/);
    assert.throws(() => watermark.recordCommittedWrite({}), /transaction ID/);
    assert.throws(() => new SQLiteCommittedWriteWatermark(database, { clock: () => "not-a-date" })
      .recordCommittedWrite({ transactionId: "tx" }), /clock/);
  } finally {
    database.close();
  }
});

test("SQLiteStorageAdapter records only committed transactions", async () => {
  const adapter = new SQLiteStorageAdapter({ databasePath: ":memory:" });
  try {
    const initial = adapter.getCommittedWriteWatermark();
    await adapter.runInTransaction(async ({ database }) => {
      database.exec("CREATE TABLE IF NOT EXISTS watermark_probe (id TEXT PRIMARY KEY);");
      database.prepare("INSERT INTO watermark_probe(id) VALUES (?)").run("committed");
    });
    const committed = adapter.getCommittedWriteWatermark();
    assert.equal(committed.sequence, initial.sequence + 1);
    await assert.rejects(adapter.runInTransaction(async ({ database }) => {
      database.prepare("INSERT INTO watermark_probe(id) VALUES (?)").run("rolled-back");
      throw new Error("rollback");
    }), /rollback/);
    assert.equal(adapter.getCommittedWriteWatermark().sequence, committed.sequence);
    assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM watermark_probe").get().count, 1);
  } finally {
    adapter.close();
  }
});


test("SQLiteStorageAdapter rolls back the watermark when commit fails", async () => {
  const adapter = new SQLiteStorageAdapter({ databasePath: ":memory:" });
  try {
    adapter.database.exec("CREATE TABLE watermark_commit_failure_probe (id TEXT PRIMARY KEY);");
    const originalCommit = adapter.transactionAdapter.commit;
    adapter.transactionAdapter.commit = () => {
      throw new Error("Simulated commit failure.");
    };
    await assert.rejects(adapter.runInTransaction(async ({ database }) => {
      database.prepare("INSERT INTO watermark_commit_failure_probe(id) VALUES (?)").run("not-committed");
    }), /Simulated commit failure/);
    adapter.transactionAdapter.commit = originalCommit;
    assert.equal(adapter.getCommittedWriteWatermark().sequence, 0);
    assert.equal(
      adapter.database.prepare("SELECT COUNT(*) AS count FROM watermark_commit_failure_probe").get().count,
      0
    );
  } finally {
    adapter.close();
  }
});

test("SQLiteStorageAdapter rolls back application writes when watermark recording fails", async () => {
  const adapter = new SQLiteStorageAdapter({ databasePath: ":memory:" });
  try {
    adapter.database.exec("CREATE TABLE watermark_record_failure_probe (id TEXT PRIMARY KEY);");
    adapter.committedWriteWatermark.clock = () => new Date(Number.NaN);
    await assert.rejects(adapter.runInTransaction(async ({ database }) => {
      database.prepare("INSERT INTO watermark_record_failure_probe(id) VALUES (?)").run("not-committed");
    }), /watermark clock/);
    assert.equal(adapter.getCommittedWriteWatermark().sequence, 0);
    assert.equal(
      adapter.database.prepare("SELECT COUNT(*) AS count FROM watermark_record_failure_probe").get().count,
      0
    );
  } finally {
    adapter.close();
  }
});
