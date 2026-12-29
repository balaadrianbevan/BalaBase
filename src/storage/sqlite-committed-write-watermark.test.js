/*
 * BALABASE SQLITE COMMITTED-WRITE WATERMARK TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SQLiteCommittedWriteWatermark } from "./sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "./sqlite-committed-write-operation.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteUserStore } from "../security/sqlite-user-store.js";
import { SQLiteSessionStore } from "../security/sqlite-session-store.js";
import { SQLiteProjectStore } from "../security/sqlite-project-store.js";
import { DatabaseShardMigrationRecoveryAuditStore } from "./database-shard-migration-recovery-audit-store.js";

const database = new DatabaseSync(":memory:");
let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log("PASS: " + name);
  } catch (error) {
    failed++;
    console.error("FAIL: " + name);
    console.error(error);
  }
}

try {
  const watermark = new SQLiteCommittedWriteWatermark(database);

  await test("Start at zero when no application writes exist", async () => {
    assert.deepEqual(watermark.read(), {
      sequence: 0,
      lastTransactionId: null,
      committedAt: null,
      historyCompleteFromSequence: 0,
      historyVersion: 1
    });
  });

  await test("Advance monotonically inside an open transaction", async () => {
    database.exec("BEGIN IMMEDIATE");
    const first = watermark.recordCommittedWrite({ transactionId: "tx-1" });
    assert.equal(first.sequence, 1);
    database.exec("COMMIT");
    assert.equal(watermark.read().sequence, 1);
  });

  await test("Roll back watermark changes with the application transaction", async () => {
    database.exec("BEGIN IMMEDIATE");
    watermark.recordCommittedWrite({ transactionId: "tx-rollback" });
    database.exec("ROLLBACK");
    assert.equal(watermark.read().sequence, 1);
    assert.equal(watermark.read().lastTransactionId, "tx-1");
  });

  await test("Reject invalid transaction identifiers", async () => {
    assert.throws(() => watermark.recordCommittedWrite({ transactionId: "" }), /transaction ID/);
    assert.throws(() => watermark.recordCommittedWrite({}), /transaction ID/);
  });

  await test("Reject an invalid database", async () => {
    assert.throws(() => new SQLiteCommittedWriteWatermark(null), /SQLite database/);
  });

  await test("Retain ordered first-unbacked-write history and verify contiguous coverage", async () => {
    const historyDb = new DatabaseSync(":memory:");
    const history = new SQLiteCommittedWriteWatermark(historyDb);
    historyDb.exec("BEGIN IMMEDIATE");
    history.recordCommittedWrite({ transactionId: "history-1" });
    historyDb.exec("COMMIT");
    const snapshotSequence = history.read().sequence;
    historyDb.exec("BEGIN IMMEDIATE");
    history.recordCommittedWrite({ transactionId: "history-2" });
    history.recordCommittedWrite({ transactionId: "history-3" });
    historyDb.exec("COMMIT");
    const first = history.readFirstCommittedWriteAfter(snapshotSequence);
    assert.equal(first.complete, true);
    assert.equal(first.eventCount, 2);
    assert.equal(first.firstWrite.sequence, snapshotSequence + 1);
    assert.equal(first.firstWrite.transactionId, "history-2");
    historyDb.close();
  });

  await test("Roll back event history and sequence together", async () => {
    const historyDb = new DatabaseSync(":memory:");
    const history = new SQLiteCommittedWriteWatermark(historyDb);
    historyDb.exec("BEGIN IMMEDIATE");
    history.recordCommittedWrite({ transactionId: "rolled-back-event" });
    historyDb.exec("ROLLBACK");
    assert.equal(history.read().sequence, 0);
    assert.equal(history.readFirstCommittedWriteAfter(0).eventCount, 0);
    historyDb.close();
  });

  await test("Mark legacy pre-history sequences as an incomplete baseline", async () => {
    const historyDb = new DatabaseSync(":memory:");
    historyDb.exec(`
      CREATE TABLE balabase_recovery_watermark (
        singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
        committed_sequence INTEGER NOT NULL,
        last_transaction_id TEXT,
        committed_at TEXT
      );
      INSERT INTO balabase_recovery_watermark VALUES (
        1, 7, 'legacy-7', '2026-12-28T00:00:00.000Z'
      );
    `);
    const history = new SQLiteCommittedWriteWatermark(historyDb);
    assert.equal(history.read().historyCompleteFromSequence, 7);
    historyDb.exec("BEGIN IMMEDIATE");
    history.recordCommittedWrite({ transactionId: "new-8" });
    historyDb.exec("COMMIT");
    assert.equal(history.readFirstCommittedWriteAfter(6).complete, false);
    assert.equal(history.readFirstCommittedWriteAfter(7).firstWrite.sequence, 8);
    historyDb.close();
  });

  await test("Roll back application data when watermark recording fails", async () => {
    const rollbackDb = new DatabaseSync(":memory:");
    rollbackDb.exec("CREATE TABLE sample (id TEXT PRIMARY KEY)");
    const brokenWatermark = { recordCommittedWrite() { throw new Error("watermark unavailable"); } };
    assert.throws(() => runSQLiteCommittedWrite(rollbackDb, brokenWatermark,
      () => rollbackDb.prepare("INSERT INTO sample(id) VALUES (?)").run("x")
    ), /watermark unavailable/);
    assert.equal(rollbackDb.prepare("SELECT COUNT(*) AS count FROM sample").get().count, 0);
    rollbackDb.close();
  });

  await test("User-store mutations advance and persist the watermark", async () => {
    const directory = mkdtempSync(join(tmpdir(), "balabase-user-watermark-"));
    const databasePath = join(directory, "users.sqlite");
    let store = new SQLiteUserStore(databasePath);
    const passwordHash = "balabase-scrypt-v1$" + "a".repeat(32) + "$" + "b".repeat(128);
    const user = store.createUser({ email: "watermark@example.test", passwordHash });
    assert.equal(store.watermark.read().sequence, 1);
    store.updatePasswordHash(user.id, passwordHash);
    assert.equal(store.watermark.read().sequence, 2);
    store.updateStatus(user.id, "disabled");
    assert.equal(store.watermark.read().sequence, 3);
    store.verifyEmail(user.id);
    assert.equal(store.watermark.read().sequence, 4);
    store.close();
    store = new SQLiteUserStore(databasePath);
    assert.equal(store.watermark.read().sequence, 4);
    assert.equal(store.deleteUser(user.id), true);
    assert.equal(store.watermark.read().sequence, 5);
    assert.equal(store.deleteUser(user.id), false);
    assert.equal(store.watermark.read().sequence, 5);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  await test("Session creation, revocation, and expired cleanup are watermarked", async () => {
    const directory = mkdtempSync(join(tmpdir(), "balabase-session-watermark-"));
    const store = new SQLiteSessionStore(join(directory, "sessions.sqlite"));
    const token1 = "a".repeat(64), now = Date.now();
    await store.create(token1, { userId: "user-1", createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString() });
    assert.equal(store.watermark.read().sequence, 1);
    assert.ok(await store.get(token1));
    assert.equal(store.watermark.read().sequence, 1);
    assert.equal(await store.delete(token1), true);
    assert.equal(store.watermark.read().sequence, 2);
    const token2 = "b".repeat(64);
    await store.create(token2, { userId: "user-1", createdAt: new Date(now - 120_000).toISOString(), expiresAt: new Date(now - 60_000).toISOString() });
    assert.equal(store.watermark.read().sequence, 3);
    assert.equal(await store.get(token2), null);
    assert.equal(store.watermark.read().sequence, 4);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  await test("Project and membership mutations are watermarked atomically", async () => {
    const directory = mkdtempSync(join(tmpdir(), "balabase-project-watermark-"));
    const store = new SQLiteProjectStore(join(directory, "projects.sqlite"));
    const project = store.createProject({ name: "Watermark Project", ownerUserId: "owner-1" });
    assert.equal(store.watermark.read().sequence, 1);
    store.updateProjectName(project.id, "owner-1", "Renamed Project");
    assert.equal(store.watermark.read().sequence, 2);
    store.addMember(project.id, "owner-1", "member-1", "viewer");
    assert.equal(store.watermark.read().sequence, 3);
    store.changeMemberRole(project.id, "owner-1", "member-1", "editor");
    assert.equal(store.watermark.read().sequence, 4);
    store.removeMember(project.id, "owner-1", "member-1");
    assert.equal(store.watermark.read().sequence, 5);
    store.deleteProject(project.id, "owner-1");
    assert.equal(store.watermark.read().sequence, 6);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  await test("Append-only recovery audit records share the watermark transaction", async () => {
    const directory = mkdtempSync(join(tmpdir(), "balabase-audit-watermark-"));
    const databasePath = join(directory, "audit.sqlite");
    let store = new DatabaseShardMigrationRecoveryAuditStore({ databasePath });
    const record = store.write({
      actorUserId: "actor-1", projectId: "project-1", resourceId: "resource-1",
      eventType: "DATABASE_SHARD_MIGRATION_RECOVERY_REQUESTED",
      permission: "database:recovery", decision: "AUTHORIZED",
      outcome: "REQUESTED", metadata: { source: "watermark-test" }
    });
    assert.ok(record.id);
    assert.equal(store.watermark.read().sequence, 1);
    store.close();
    store = new DatabaseShardMigrationRecoveryAuditStore({ databasePath });
    assert.equal(store.watermark.read().sequence, 1);
    assert.equal(store.countByProject("actor-1", "project-1"), 1);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
} finally {
  database.close();
  console.log("\nPASSED: " + passed + "\nFAILED: " + failed);
  if (failed > 0) process.exitCode = 1;
}
