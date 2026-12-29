import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SQLiteSecurityAuditStore } from "./security-audit-store.js";

function temporaryDirectory() {
  return mkdtempSync(path.join(tmpdir(), "balabase-security-audit-"));
}

test("security audit accepts allowlisted events and verifies its hash chain", () => {
  const directory = temporaryDirectory();
  const databasePath = path.join(directory, "audit.sqlite");
  const store = new SQLiteSecurityAuditStore(databasePath);
  try {
    const first = store.record({
      eventType: "auth.login.succeeded",
      userId: "audit-user",
      details: { method: "password+mfa", factor: "totp" }
    });
    const second = store.record({
      eventType: "auth.password_changed",
      userId: "audit-user",
      requestId: "request-2",
      details: { reason: "user_requested" }
    });
    assert.equal(first.sequenceNumber, 1);
    assert.equal(second.sequenceNumber, 2);
    assert.deepEqual(store.verifyIntegrity(), {
      valid: true,
      checkedEvents: 2,
      firstInvalidSequence: null
    });
    const events = store.listForUser("audit-user");
    assert.equal(events.length, 2);
    assert.equal(events[0].eventType, "auth.password_changed");
    assert.equal(events[1].eventType, "auth.login.succeeded");
    assert.throws(() => store.record({
      eventType: "auth.login.succeeded",
      userId: "audit-user",
      details: { token: "secret" }
    }));
    assert.throws(() => store.record({ eventType: "auth.untrusted.event" }));
    assert.equal(store.checkConnection(), true);
  } finally {
    store.close();
  }

  const reopened = new SQLiteSecurityAuditStore(databasePath);
  try {
    assert.deepEqual(reopened.verifyIntegrity(), {
      valid: true,
      checkedEvents: 2,
      firstInvalidSequence: null
    });
    assert.equal(reopened.record({ eventType: "auth.logout.succeeded", userId: "audit-user" }).sequenceNumber, 3);
  } finally {
    reopened.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("security audit detects modified event data", () => {
  const directory = temporaryDirectory();
  const store = new SQLiteSecurityAuditStore(path.join(directory, "audit.sqlite"));
  try {
    store.record({ eventType: "auth.login.succeeded", userId: "audit-user" });
    store.record({ eventType: "auth.logout.succeeded", userId: "audit-user" });
    store.db.prepare("UPDATE security_audit_events SET details_json = ? WHERE sequence_number = 1")
      .run(JSON.stringify({ reason: "tampered" }));
    assert.deepEqual(store.verifyIntegrity(), {
      valid: false,
      checkedEvents: 0,
      firstInvalidSequence: 1
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("security audit detects removed middle events and broken sequence continuity", () => {
  const directory = temporaryDirectory();
  const store = new SQLiteSecurityAuditStore(path.join(directory, "audit.sqlite"));
  try {
    store.record({ eventType: "auth.login.succeeded", userId: "audit-user" });
    store.record({ eventType: "auth.logout.succeeded", userId: "audit-user" });
    store.record({ eventType: "auth.login.succeeded", userId: "audit-user" });
    store.db.prepare("DELETE FROM security_audit_events WHERE sequence_number = 2").run();
    assert.deepEqual(store.verifyIntegrity(), {
      valid: false,
      checkedEvents: 1,
      firstInvalidSequence: 2
    });
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("security audit upgrades existing records without losing history", () => {
  const directory = temporaryDirectory();
  const databasePath = path.join(directory, "legacy-audit.sqlite");
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE security_audit_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      user_id TEXT,
      occurred_at TEXT NOT NULL,
      request_id TEXT,
      details_json TEXT NOT NULL
    );
  `);
  legacy.prepare(`
    INSERT INTO security_audit_events
      (event_id, event_type, user_id, occurred_at, request_id, details_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run("legacy-event", "auth.login.succeeded", "legacy-user", "2026-01-01T00:00:00.000Z", null, "{}");
  legacy.close();

  const store = new SQLiteSecurityAuditStore(databasePath);
  try {
    assert.deepEqual(store.verifyIntegrity(), {
      valid: true,
      checkedEvents: 1,
      firstInvalidSequence: null
    });
    assert.equal(store.listForUser("legacy-user")[0].eventId, "legacy-event");
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
