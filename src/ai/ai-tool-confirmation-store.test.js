import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { SQLiteAiToolConfirmationStore } from "./ai-tool-confirmation-store.js";

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-ai-confirmation-"));
  const store = new SQLiteAiToolConfirmationStore(path.join(directory, "confirmations.sqlite"));
  return {
    store,
    close() {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  };
}
const binding = Object.freeze({
  userId: "user-1",
  scopeType: "project",
  scopeId: "project-1",
  tool: "database.create-record",
  inputHash: createHash("sha256").update('{"collection":"tasks","data":{"title":"Example"}}').digest("hex")
});

test("persists only a token digest and returns a bounded one-time confirmation token", () => {
  const f = fixture();
  try {
    const issued = f.store.issue({ ...binding, now: 10000, ttlMs: 60000 });
    assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(issued.expiresAt, 70000);
    const row = f.store.db.prepare("SELECT token_hash, user_id, scope_type, scope_id, tool_name, input_hash FROM ai_tool_confirmations").get();
    assert.equal(row.token_hash, createHash("sha256").update(issued.token).digest("hex"));
    assert.notEqual(row.token_hash, issued.token);
    assert.equal(row.user_id, binding.userId);
    assert.equal(f.store.checkConnection(), true);
  } finally { f.close(); }
});

test("consumes a confirmation exactly once", () => {
  const f = fixture();
  try {
    const { token } = f.store.issue({ ...binding, now: 10000 });
    assert.equal(f.store.consume({ ...binding, token, now: 10001 }), true);
    assert.equal(f.store.consume({ ...binding, token, now: 10002 }), false);
  } finally { f.close(); }
});

test("binds confirmation to user, scope, tool and canonical input hash", () => {
  const f = fixture();
  try {
    const { token } = f.store.issue({ ...binding, now: 10000 });
    assert.equal(f.store.consume({ ...binding, userId: "another-user", token, now: 10001 }), false);
    assert.equal(f.store.consume({ ...binding, scopeId: "another-project", token, now: 10001 }), false);
    assert.equal(f.store.consume({ ...binding, tool: "database.delete-record", token, now: 10001 }), false);
    assert.equal(f.store.consume({ ...binding, inputHash: "a".repeat(64), token, now: 10001 }), false);
    assert.equal(f.store.consume({ ...binding, token, now: 10001 }), true);
  } finally { f.close(); }
});

test("rejects expired confirmations and removes expired records", () => {
  const f = fixture();
  try {
    const { token } = f.store.issue({ ...binding, now: 10000, ttlMs: 1000 });
    assert.equal(f.store.consume({ ...binding, token, now: 11000 }), false);
    assert.equal(f.store.cleanupExpired(11000), 1);
  } finally { f.close(); }
});

test("validates confirmation bindings and lifetime before writing", () => {
  const f = fixture();
  try {
    assert.throws(() => f.store.issue({ ...binding, scopeType: "global" }), { code: "INVALID_CONFIRMATION_BINDING" });
    assert.throws(() => f.store.issue({ ...binding, inputHash: "not-a-hash" }), { code: "INVALID_CONFIRMATION_BINDING" });
    assert.throws(() => f.store.issue({ ...binding, ttlMs: 999 }), { code: "INVALID_CONFIRMATION_LIFETIME" });
    assert.equal(f.store.db.prepare("SELECT COUNT(*) AS count FROM ai_tool_confirmations").get().count, 0);
  } finally { f.close(); }
});

test("invalid or malformed tokens never consume a stored confirmation", () => {
  const f = fixture();
  try {
    const { token } = f.store.issue({ ...binding, now: 10000 });
    assert.equal(f.store.consume({ ...binding, token: "not-a-token", now: 10001 }), false);
    assert.equal(f.store.consume({ ...binding, token, now: 10001 }), true);
  } finally { f.close(); }
});
