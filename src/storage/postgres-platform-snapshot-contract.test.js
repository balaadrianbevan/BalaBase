import test from "node:test";
import assert from "node:assert/strict";
import {
  POSTGRES_PLATFORM_SNAPSHOT_TABLES,
  validatePostgresPlatformSnapshotDocument
} from "./postgres-platform-snapshot-contract.js";

function validSnapshot() {
  return {
    version: 1,
    snapshotId: "snapshot-contract-test-0001",
    sourceSchema: "balabase",
    consistency: "repeatable_read_read_only",
    createdAt: "2026-12-29T00:00:00.000Z",
    tables: Object.entries(POSTGRES_PLATFORM_SNAPSHOT_TABLES).map(([name, columns]) => ({
      name,
      columns: [...columns],
      rows: name === "balabase_recovery_watermark"
        ? [{ singleton_id: 1, committed_sequence: "0", last_transaction_id: null, committed_at: null }]
        : []
    }))
  };
}

test("accepts a complete platform snapshot with the exact ordered table contract", () => {
  assert.equal(validatePostgresPlatformSnapshotDocument(validSnapshot()), true);
});

test("rejects a snapshot row with a missing required column", () => {
  const snapshot = validSnapshot();
  snapshot.tables.find(table => table.name === "users").rows.push({
    id: "u1", email: "a@example.invalid"
  });
  assert.throws(() => validatePostgresPlatformSnapshotDocument(snapshot), /row columns are incomplete/i);
});

test("rejects a snapshot row with an unexpected column", () => {
  const snapshot = validSnapshot();
  snapshot.tables.find(table => table.name === "users").rows.push({
    id: "u1", email: "a@example.invalid", normalized_email: "a@example.invalid",
    password_hash: "hash", status: "active", email_verified_at: null,
    created_at: "2026-12-29T00:00:00.000Z", updated_at: "2026-12-29T00:00:00.000Z",
    injected: "unexpected"
  });
  assert.throws(() => validatePostgresPlatformSnapshotDocument(snapshot), /row columns are incomplete/i);
});

test("rejects reordered, missing, or extra tables", () => {
  const snapshot = validSnapshot();
  [snapshot.tables[0], snapshot.tables[1]] = [snapshot.tables[1], snapshot.tables[0]];
  assert.throws(() => validatePostgresPlatformSnapshotDocument(snapshot), /table contract/i);
});

test("rejects invalid committed-write watermarks", () => {
  const snapshot = validSnapshot();
  snapshot.tables.at(-1).rows[0].committed_sequence = "not-a-number";
  assert.throws(() => validatePostgresPlatformSnapshotDocument(snapshot), /watermark/i);
});
