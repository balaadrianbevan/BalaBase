import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteRealtimeEventStore } from "./sqlite-realtime-event-store.js";
import { RealtimeEventBroker } from "./realtime-event-broker.js";

test("persists project-scoped events across store and broker restarts", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-realtime-store-"));
  const path = join(directory, "events.sqlite");
  try {
    let store = new SQLiteRealtimeEventStore(path);
    const broker = new RealtimeEventBroker({ eventStore: store });
    const published = broker.publish({ projectId: "project-a", topic: "orders", type: "created", payload: { id: 1 } });
    broker.close(); store.close();
    store = new SQLiteRealtimeEventStore(path);
    const replayBroker = new RealtimeEventBroker({ eventStore: store });
    assert.deepEqual(replayBroker.replay({ projectId: "project-a", topic: "orders" }).map(event => event.id), [published.event.id]);
    assert.deepEqual(replayBroker.replay({ projectId: "project-b", topic: "orders" }), []);
    assert.deepEqual(replayBroker.replay({ projectId: "project-a", topic: "other" }), []);
    assert.equal(store.getStats().retainedEvents, 1);
    replayBroker.close(); store.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("replay resumes strictly after a scoped event cursor", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-realtime-cursor-"));
  const store = new SQLiteRealtimeEventStore(join(directory, "events.sqlite"));
  const broker = new RealtimeEventBroker({ eventStore: store });
  try {
    const first = broker.publish({ projectId: "p1", topic: "updates", payload: { n: 1 } }).event;
    const second = broker.publish({ projectId: "p1", topic: "updates", payload: { n: 2 } }).event;
    broker.publish({ projectId: "p2", topic: "updates", payload: { n: 3 } });
    assert.deepEqual(broker.replay({ projectId: "p1", topic: "updates", afterEventId: first.id }).map(event => event.id), [second.id]);
    assert.throws(() => broker.replay({ projectId: "p1", topic: "updates", afterEventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }), { code: "REPLAY_CURSOR_NOT_FOUND" });
  } finally { broker.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("persistence failure prevents delivery and acknowledgement", () => {
  const broker = new RealtimeEventBroker({ eventStore: { append() { throw new Error("disk full"); }, listAfter() { return []; } } });
  let delivered = 0;
  broker.subscribe({ projectId: "p1", topic: "updates", listener() { delivered++; } });
  assert.throws(() => broker.publish({ projectId: "p1", topic: "updates", payload: {} }), { code: "EVENT_PERSISTENCE_FAILED" });
  assert.equal(delivered, 0);
  assert.equal(broker.getStats().publishedEvents, 0);
  broker.close();
});


test("creates private database files and nested directories", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-realtime-permissions-"));
  const path = join(directory, "nested", "events.sqlite");
  const store = new SQLiteRealtimeEventStore(path);
  try {
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(store.getStats().retainedEvents, 0);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});


test("enforces bounded retention and rejects expired replay cursors", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-realtime-retention-"));
  const store = new SQLiteRealtimeEventStore({
    databasePath: join(directory, "events.sqlite"),
    retentionLimit: 100
  });
  const broker = new RealtimeEventBroker({ eventStore: store });
  try {
    const first = broker.publish({
      projectId: "p1", topic: "updates", payload: { n: 0 }
    }).event;
    for (let n = 1; n <= 100; n++) {
      broker.publish({ projectId: "p1", topic: "updates", payload: { n } });
    }
    assert.equal(store.getStats().retainedEvents, 100);
    assert.throws(
      () => broker.replay({ projectId: "p1", topic: "updates", afterEventId: first.id }),
      { code: "REPLAY_CURSOR_NOT_FOUND" }
    );
    const retained = broker.replay({ projectId: "p1", topic: "updates" });
    assert.equal(retained.length, 100);
    assert.equal(retained[0].payload.n, 1);
    assert.equal(retained.at(-1).payload.n, 100);
  } finally {
    broker.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("validates direct append input and enforces persisted payload byte limits", () => {
  const directory = mkdtempSync(join(tmpdir(), "balabase-realtime-validation-"));
  const store = new SQLiteRealtimeEventStore({
    databasePath: join(directory, "events.sqlite"),
    maxPayloadBytes: 32
  });
  const valid = {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "p1", topic: "updates", type: "changed",
    payload: { ok: true }, createdAt: 1
  };
  try {
    for (const patch of [
      { id: "not-a-uuid" },
      { projectId: " " },
      { projectId: "p".repeat(129) },
      { topic: "../private" },
      { type: "not an event type" }
    ]) {
      assert.throws(() => store.append({ ...valid, ...patch }), { code: "INVALID_EVENT" });
    }
    assert.throws(
      () => store.append({ ...valid, payload: "x".repeat(33) }),
      { code: "EVENT_TOO_LARGE" }
    );
    assert.equal(store.getStats().retainedEvents, 0,
      "invalid events must be rejected before persistence");
    assert.equal(store.append(valid), true);
    assert.equal(store.getStats().retainedEvents, 1);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects unsafe retention limits", () => {
  assert.throws(
    () => new SQLiteRealtimeEventStore({ databasePath: "/tmp/not-created.sqlite", retentionLimit: 99 }),
    /between 100 and 1000000/
  );
});
