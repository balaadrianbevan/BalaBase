import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteSecurityAuditStore } from "./security-audit-store.js";
import {
  BalaBaseSecurityAuditAnchor,
  SecurityAuditAnchorError
} from "./security-audit-anchor.js";

function setup() {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-audit-anchor-"));
  const auditStore = new SQLiteSecurityAuditStore(path.join(directory, "audit.sqlite"));
  const records = new Map();
  let appendCalls = 0;
  const anchorStore = {
    async appendImmutableAnchor(checkpoint) {
      appendCalls += 1;
      if (records.has(checkpoint.sequenceNumber)) {
        const error = new Error("Anchor already exists.");
        error.code = "IMMUTABLE_CONFLICT";
        throw error;
      }
      records.set(checkpoint.sequenceNumber, Object.freeze({ ...checkpoint }));
      return true;
    },
    async getImmutableAnchor(sequenceNumber) {
      return records.get(sequenceNumber) || null;
    },
    async getLatestImmutableAnchor() {
      const latest = [...records.values()].sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0];
      return latest || null;
    }
  };
  return {
    directory, auditStore, anchorStore, records,
    get appendCalls() { return appendCalls; },
    coordinator: new BalaBaseSecurityAuditAnchor({ auditStore, anchorStore })
  };
}

test("external audit anchor requires a provider with create-only and read capabilities", () => {
  assert.throws(
    () => new BalaBaseSecurityAuditAnchor({ auditStore: {}, anchorStore: {} }),
    /verifiable security audit store/
  );
});

test("anchorLatest does not claim success when the local audit log is empty", async () => {
  const env = setup();
  try {
    assert.deepEqual(await env.coordinator.anchorLatest(), {
      anchored: false,
      reason: "NO_AUDIT_EVENTS"
    });
    assert.equal(env.appendCalls, 0);
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("anchoring detects a completely empty local database when external history exists", async () => {
  const env = setup();
  try {
    env.records.set(4, {
      sequenceNumber: 4,
      eventHash: "d".repeat(64)
    });
    await assert.rejects(
      () => env.coordinator.anchorLatest(),
      error => error instanceof SecurityAuditAnchorError &&
        error.code === "LOCAL_AUDIT_BEHIND_EXTERNAL_ANCHOR"
    );
    assert.equal(env.records.size, 1);
    assert.equal(env.appendCalls, 0);
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("external immutable anchor persists and verifies a checkpoint", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    env.auditStore.record({ eventType: "auth.password_changed", userId: "anchor-user" });
    const anchored = await env.coordinator.anchorLatest();
    assert.equal(anchored.anchored, true);
    assert.equal(anchored.sequenceNumber, 2);
    assert.equal(env.appendCalls, 1);
    assert.deepEqual(await env.coordinator.verifyAnchoredHistory(), {
      valid: true,
      anchored: true,
      anchoredSequenceNumber: 2,
      latestSequenceNumber: 2,
      unanchoredEvents: 0
    });
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("repeated anchoring is idempotent and does not overwrite an immutable checkpoint", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    await env.coordinator.anchorLatest();
    await env.coordinator.anchorLatest();
    assert.equal(env.appendCalls, 1);
    assert.equal(env.records.size, 1);
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("concurrent anchor workers converge on one identical immutable checkpoint", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    const results = await Promise.all([
      env.coordinator.anchorLatest(),
      env.coordinator.anchorLatest()
    ]);
    assert.equal(results.every(result => result.anchored && result.sequenceNumber === 1), true);
    assert.equal(env.records.size, 1);
    assert.equal((await env.coordinator.verifyAnchoredHistory()).valid, true);
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("verification detects deletion of an externally anchored tail", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    env.auditStore.record({ eventType: "auth.logout.succeeded", userId: "anchor-user" });
    await env.coordinator.anchorLatest();
    env.auditStore.db.prepare("DELETE FROM security_audit_events WHERE sequence_number = 2").run();
    const result = await env.coordinator.verifyAnchoredHistory();
    assert.equal(result.valid, false);
    assert.equal(result.reason, "ANCHORED_HISTORY_MISSING");
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("anchoring refuses to overwrite a newer external checkpoint after local rollback", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    env.auditStore.record({ eventType: "auth.logout.succeeded", userId: "anchor-user" });
    await env.coordinator.anchorLatest();
    env.auditStore.db.prepare("DELETE FROM security_audit_events WHERE sequence_number = 2").run();
    await assert.rejects(
      () => env.coordinator.anchorLatest(),
      error => error instanceof SecurityAuditAnchorError &&
        error.code === "LOCAL_AUDIT_BEHIND_EXTERNAL_ANCHOR"
    );
    assert.equal(env.records.get(2).sequenceNumber, 2);
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("anchoring refuses to extend a locally rewritten history that conflicts with an older external checkpoint", async () => {
  let appendCalls = 0;
  const auditStore = {
    verifyIntegrity() { return { valid: true, checkedEvents: 2 }; },
    getLatestCheckpoint() { return { sequenceNumber: 2, eventHash: "b".repeat(64) }; },
    getCheckpointAt(sequenceNumber) {
      return sequenceNumber === 1
        ? { sequenceNumber: 1, eventHash: "c".repeat(64) }
        : { sequenceNumber: 2, eventHash: "b".repeat(64) };
    }
  };
  const anchorStore = {
    async getLatestImmutableAnchor() {
      return { sequenceNumber: 1, eventHash: "a".repeat(64) };
    },
    async getImmutableAnchor() { return null; },
    async appendImmutableAnchor() { appendCalls += 1; }
  };
  const coordinator = new BalaBaseSecurityAuditAnchor({ auditStore, anchorStore });
  await assert.rejects(
    () => coordinator.anchorLatest(),
    error => error instanceof SecurityAuditAnchorError &&
      error.code === "EXTERNAL_ANCHOR_HISTORY_MISMATCH"
  );
  assert.equal(appendCalls, 0);
});

test("anchoring may extend history when the previous external checkpoint matches locally", async () => {
  const auditStore = {
    verifyIntegrity() { return { valid: true, checkedEvents: 2 }; },
    getLatestCheckpoint() { return { sequenceNumber: 2, eventHash: "b".repeat(64) }; },
    getCheckpointAt(sequenceNumber) {
      return sequenceNumber === 1
        ? { sequenceNumber: 1, eventHash: "a".repeat(64) }
        : { sequenceNumber: 2, eventHash: "b".repeat(64) };
    }
  };
  const anchors = new Map([[1, { sequenceNumber: 1, eventHash: "a".repeat(64) }]]);
  const anchorStore = {
    async getLatestImmutableAnchor() { return anchors.get(1); },
    async getImmutableAnchor(sequenceNumber) { return anchors.get(sequenceNumber) || null; },
    async appendImmutableAnchor(checkpoint) { anchors.set(checkpoint.sequenceNumber, { ...checkpoint }); }
  };
  const coordinator = new BalaBaseSecurityAuditAnchor({ auditStore, anchorStore });
  const result = await coordinator.anchorLatest();
  assert.equal(result.anchored, true);
  assert.equal(result.sequenceNumber, 2);
  assert.equal(anchors.size, 2);
});

test("verification detects a modified checkpoint even if the anchor provider is intact", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    await env.coordinator.anchorLatest();
    env.auditStore.db.prepare("UPDATE security_audit_events SET details_json = ? WHERE sequence_number = 1")
      .run(JSON.stringify({ reason: "tampered" }));
    const result = await env.coordinator.verifyAnchoredHistory();
    assert.equal(result.valid, false);
    assert.equal(result.reason, "LOCAL_AUDIT_CHAIN_INVALID");
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("verification reports events that have not yet been externally anchored", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    await env.coordinator.anchorLatest();
    env.auditStore.record({ eventType: "auth.logout.succeeded", userId: "anchor-user" });
    const result = await env.coordinator.verifyAnchoredHistory();
    assert.equal(result.valid, true);
    assert.equal(result.anchoredSequenceNumber, 1);
    assert.equal(result.latestSequenceNumber, 2);
    assert.equal(result.unanchoredEvents, 1);
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});

test("anchor provider persistence failure is never reported as success", async () => {
  const env = setup();
  try {
    env.auditStore.record({ eventType: "auth.login.succeeded", userId: "anchor-user" });
    env.anchorStore.getImmutableAnchor = async () => null;
    await assert.rejects(
      () => env.coordinator.anchorLatest(),
      error => error instanceof SecurityAuditAnchorError &&
        error.code === "ANCHOR_PERSISTENCE_UNCONFIRMED"
    );
  } finally {
    env.auditStore.close();
    rmSync(env.directory, { recursive: true, force: true });
  }
});
