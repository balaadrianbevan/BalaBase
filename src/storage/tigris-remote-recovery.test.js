import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { TigrisRemoteRetentionManager } from "./tigris-remote-retention-manager.js";
import { TigrisRemoteRestoreService } from "./tigris-remote-restore-service.js";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
test("retention plans protect newest objects and requires explicit confirmation", async () => {
  const deleted = [], storage = { listAllObjects: async () => [{ key: "database/core/new.sqlite", lastModified: "2026-12-26T00:00:00Z", sizeBytes: 10 }, { key: "database/core/old.sqlite", lastModified: "2026-10-01T00:00:00Z", sizeBytes: 10 }], deleteObject: async ({key}) => deleted.push(key) };
  const manager = new TigrisRemoteRetentionManager({ objectStorage: storage, clock: () => new Date("2026-12-27T00:00:00Z") });
  const plan = await manager.plan({ prefix: "database/core/", keepLast: 1, maxAgeDays: 30 });
  assert.deepEqual(plan.candidates.map(x => x.key), ["database/core/old.sqlite"]); assert.equal((await manager.apply(plan)).dryRun, true); assert.equal(deleted.length, 0);
  assert.deepEqual((await manager.apply(plan, { confirm: true })).deleted, ["database/core/old.sqlite"]);
});
test("retention rechecks remote state before deleting a newly protected object", async () => {
  let calls = 0, deleted = [];
  const storage = { listAllObjects: async () => calls++ === 0 ? [{key:"database/core/old.sqlite",lastModified:"2026-10-01T00:00:00Z"}] : [{key:"database/core/old.sqlite",lastModified:"2026-12-26T00:00:00Z"}], deleteObject: async ({key}) => deleted.push(key) };
  const manager = new TigrisRemoteRetentionManager({ objectStorage: storage, clock: () => new Date("2026-12-27T00:00:00Z") });
  const plan = await manager.plan({ prefix: "database/core/", keepLast: 1, maxAgeDays: 30 });
  const result = await manager.apply(plan, { confirm: true }); assert.equal(result.deleted.length, 0); assert.equal(deleted.length, 0);
});
test("remote restore verifies hash and SQLite integrity before isolated publication", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-tigris-restore-")), source = join(root, "source.sqlite"), destination = join(root, "isolated", "restored.sqlite");
  mkdirSync(join(root, "isolated"));
  const db = new DatabaseSync(source);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL); INSERT INTO database_collections VALUES ('c1','sample'); INSERT INTO database_records VALUES ('r1','c1','synthetic');"); db.close();
  const bytes = readFileSync(source), objectStorage = { getObject: async () => ({ body: bytes, sha256: hash(bytes) }) };
  try {
    const service = new TigrisRemoteRestoreService({ objectStorage });
    const result = await service.restoreDatabase({ key: "database/core/backup.sqlite", expectedSha256: hash(bytes), destinationPath: destination, requiredTables: ["database_collections", "database_records"] });
    assert.equal(result.success, true); assert.equal(result.isolated, true); assert.equal(hash(readFileSync(destination)), hash(bytes));
    await assert.rejects(service.restoreDatabase({ key: "database/core/backup.sqlite", expectedSha256: "0".repeat(64), destinationPath: join(root, "isolated", "bad.sqlite") }), /SHA-256/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("retention rejects prefixes outside supported backup namespaces", async () => {
  const manager = new TigrisRemoteRetentionManager({ objectStorage: { listAllObjects: async () => [], deleteObject: async () => {} } });
  await assert.rejects(manager.plan({ prefix: "users/" }), /prefix/);
});
