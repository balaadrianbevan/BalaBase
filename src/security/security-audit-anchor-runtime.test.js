import assert from "node:assert/strict";
import { test } from "node:test";
import { SecurityAuditAnchorRuntime } from "./security-audit-anchor-runtime.js";

function createRuntime(overrides = {}) {
  let checkpoint = { sequenceNumber: 1, eventHash: "a".repeat(64) };
  let anchors = null;
  let calls = 0;
  let now = 1000;
  const auditStore = {
    getLatestCheckpoint() { return checkpoint; }
  };
  const coordinator = {
    async anchorLatest() {
      calls += 1;
      if (overrides.anchorError) throw overrides.anchorError;
      anchors = { ...checkpoint };
      return { anchored: true, ...anchors };
    },
    async verifyAnchoredHistory() {
      if (overrides.verifyError) throw overrides.verifyError;
      return anchors
        ? { valid: true, anchored: true, anchoredSequenceNumber: anchors.sequenceNumber, latestSequenceNumber: checkpoint.sequenceNumber, unanchoredEvents: checkpoint.sequenceNumber - anchors.sequenceNumber }
        : { valid: false, anchored: false, reason: "NO_EXTERNAL_ANCHOR" };
    }
  };
  return {
    runtime: new SecurityAuditAnchorRuntime({ coordinator, auditStore, intervalMs: 60000, clock: () => now }),
    setCheckpoint(value) { checkpoint = value; },
    advance(ms) { now += ms; },
    get calls() { return calls; }
  };
}

test("audit anchor runtime rejects unsafe scheduling intervals", () => {
  const env = createRuntime();
  assert.throws(
    () => new SecurityAuditAnchorRuntime({
      coordinator: { anchorLatest() {}, verifyAnchoredHistory() {} },
      auditStore: { getLatestCheckpoint() {} },
      intervalMs: 1000
    }),
    /between 60000/
  );
  return env.runtime.close();
});

test("audit anchor runtime anchors immediately and reports verified health", async () => {
  const env = createRuntime();
  try {
    const result = await env.runtime.runNow();
    assert.equal(result.anchored, true);
    const health = await env.runtime.check();
    assert.equal(health.healthy, true);
    assert.equal(health.anchoredSequenceNumber, 1);
    assert.equal(env.calls, 1);
  } finally {
    await env.runtime.close();
  }
});

test("audit anchor runtime coalesces concurrent anchor requests", async () => {
  let release;
  let calls = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const runtime = new SecurityAuditAnchorRuntime({
    auditStore: { getLatestCheckpoint() { return { sequenceNumber: 1, eventHash: "b".repeat(64) }; } },
    coordinator: {
      async anchorLatest() { calls += 1; await pending; return { anchored: true }; },
      async verifyAnchoredHistory() { return { valid: true }; }
    },
    intervalMs: 60000
  });
  try {
    const first = runtime.runNow();
    const second = runtime.runNow();
    assert.equal(calls, 1);
    release();
    await Promise.all([first, second]);
    assert.equal(calls, 1);
  } finally {
    await runtime.close();
  }
});

test("audit anchor runtime fails health when persisted history is not externally anchored", async () => {
  const env = createRuntime();
  try {
    const health = await env.runtime.check();
    assert.equal(health.healthy, false);
    assert.equal(health.reason, "NO_EXTERNAL_ANCHOR");
  } finally {
    await env.runtime.close();
  }
});

test("audit anchor runtime tolerates a fresh unanchored tail but fails when anchoring becomes overdue", async () => {
  const env = createRuntime();
  try {
    await env.runtime.runNow();
    env.setCheckpoint({ sequenceNumber: 2, eventHash: "c".repeat(64) });
    const recentHealth = await env.runtime.check();
    assert.equal(recentHealth.valid, true);
    assert.equal(recentHealth.unanchoredEvents, 1);
    assert.equal(recentHealth.healthy, true);
    env.advance(120001);
    const overdueHealth = await env.runtime.check();
    assert.equal(overdueHealth.unanchoredEvents, 1);
    assert.equal(overdueHealth.healthy, false);
  } finally {
    await env.runtime.close();
  }
});

test("audit anchor runtime reports no-event state without degrading readiness", async () => {
  const env = createRuntime();
  env.setCheckpoint(null);
  try {
    const health = await env.runtime.check();
    assert.equal(health.healthy, true);
    assert.equal(health.reason, "NO_AUDIT_EVENTS");
  } finally {
    await env.runtime.close();
  }
});

test("audit anchor runtime fails health if local audit history is empty but an external anchor exists", async () => {
  const runtime = new SecurityAuditAnchorRuntime({
    auditStore: { getLatestCheckpoint() { return null; } },
    coordinator: {
      async anchorLatest() { throw new Error("local history is behind"); },
      async verifyAnchoredHistory() {
        return { valid: false, anchored: true, reason: "ANCHORED_HISTORY_MISSING" };
      }
    },
    intervalMs: 60000
  });
  try {
    const health = await runtime.check();
    assert.equal(health.healthy, false);
    assert.equal(health.reason, "ANCHORED_HISTORY_MISSING");
  } finally {
    await runtime.close();
  }
});

test("audit anchor runtime records provider failures without exposing error messages", async () => {
  const env = createRuntime({ anchorError: Object.assign(new Error("secret provider detail"), { code: "PROVIDER_DOWN" }) });
  try {
    await assert.rejects(() => env.runtime.runNow(), /secret provider detail/);
    const health = await env.runtime.check();
    assert.equal(health.healthy, false);
    assert.equal(health.lastErrorCode, "PROVIDER_DOWN");
  } finally {
    await env.runtime.close();
  }
});
