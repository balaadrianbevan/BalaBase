import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteSecurityAuditStore } from "./security-audit-store.js";

test("security audit accepts allowlisted events and lists them without secrets", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-security-audit-"));
  const store = new SQLiteSecurityAuditStore(path.join(directory, "audit.sqlite"));
  try {
    const result = store.record({
      eventType: "auth.login.succeeded",
      userId: "audit-user",
      details: { method: "password+mfa", factor: "totp" }
    });
    assert.ok(result.eventId);
    const events = store.listForUser("audit-user");
    assert.equal(events.length, 1);
    assert.equal(events[0].eventType, "auth.login.succeeded");
    assert.throws(() => store.record({ eventType: "auth.login.succeeded", userId: "audit-user", details: { token: "secret" } }));
    assert.throws(() => store.record({ eventType: "auth.untrusted.event" }));
    assert.equal(store.checkConnection(), true);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
