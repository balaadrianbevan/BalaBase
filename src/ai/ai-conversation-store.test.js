import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SQLiteAiConversationStore } from "./ai-conversation-store.js";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "balabase-ai-conversations-"));
  let now = 1000;
  const store = new SQLiteAiConversationStore(join(directory, "ai.sqlite"), { now: () => now++ });
  return { store, databasePath: join(directory, "ai.sqlite"), cleanup() { try { store.close(); } catch {} rmSync(directory, { recursive: true, force: true }); } };
}

test("persists bounded conversations across store instances", () => {
  const f = fixture();
  try {
    const created = f.store.create({ projectId: "p1", userId: "u1", title: "Database help", messages: [{ role: "user", content: "Explain ACID" }] });
    const reopened = new SQLiteAiConversationStore(f.databasePath);
    try {
      assert.equal(reopened.get({ id: created.id, projectId: "p1", userId: "u1" }).title, "Database help");
    } finally { reopened.close(); }
  } finally { f.cleanup(); }
});

test("isolates conversations by both owner and project", () => {
  const f = fixture();
  try {
    const row = f.store.create({ projectId: "p1", userId: "u1", messages: [{ role: "user", content: "private" }] });
    assert.equal(f.store.get({ id: row.id, projectId: "p2", userId: "u1" }), null);
    assert.equal(f.store.get({ id: row.id, projectId: "p1", userId: "u2" }), null);
    assert.equal(f.store.delete({ id: row.id, projectId: "p1", userId: "u2" }), false);
    assert.equal(f.store.get({ id: row.id, projectId: "p1", userId: "u1" }).messages[0].content, "private");
  } finally { f.cleanup(); }
});

test("supports owner-scoped listing, updates and deletion", () => {
  const f = fixture();
  try {
    const row = f.store.create({ projectId: "p1", userId: "u1", messages: [{ role: "user", content: "hello" }] });
    const updated = f.store.update({ id: row.id, projectId: "p1", userId: "u1", title: "Renamed", messages: [{ role: "user", content: "updated" }] });
    assert.equal(updated.title, "Renamed");
    assert.equal(updated.messages[0].content, "updated");
    assert.equal(f.store.list({ projectId: "p1", userId: "u1" }).length, 1);
    assert.equal(f.store.list({ projectId: "p1", userId: "u2" }).length, 0);
    assert.equal(f.store.delete({ id: row.id, projectId: "p1", userId: "u1" }), true);
    assert.equal(f.store.get({ id: row.id, projectId: "p1", userId: "u1" }), null);
  } finally { f.cleanup(); }
});

test("rejects malformed and oversized messages and invalid page limits", () => {
  const f = fixture();
  try {
    assert.throws(() => f.store.create({ projectId: "p1", userId: "u1", messages: [{ role: "tool", content: "x" }] }), { code: "INVALID_AI_MESSAGES" });
    assert.throws(() => f.store.create({ projectId: "p1", userId: "u1", messages: [{ role: "user", content: "x".repeat(24001) }] }), { code: "INVALID_AI_MESSAGES" });
    assert.throws(() => f.store.list({ projectId: "p1", userId: "u1", limit: 1000 }), { code: "INVALID_AI_CONVERSATION_PAGE" });
  } finally { f.cleanup(); }
});
