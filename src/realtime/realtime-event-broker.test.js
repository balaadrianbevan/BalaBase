import test from "node:test";
import assert from "node:assert/strict";
import { RealtimeEventBroker } from "./realtime-event-broker.js";

test("delivers events only to the exact project and topic", () => {
  const broker = new RealtimeEventBroker();
  const received = [];
  const stop = broker.subscribe({ projectId: "p1", topic: "orders.created", listener: event => received.push(event) });
  broker.subscribe({ projectId: "p2", topic: "orders.created", listener: event => received.push({ other: event }) });
  const result = broker.publish({ projectId: "p1", topic: "orders.created", type: "created", payload: { id: "o1" } });
  assert.equal(result.delivered, 1);
  assert.equal(received.length, 1);
  assert.equal(received[0].projectId, "p1");
  assert.equal(received[0].payload.id, "o1");
  stop();
  assert.equal(broker.getStats().subscribers, 1);
  broker.close();
});

test("enforces global and per-topic subscriber bounds", () => {
  const broker = new RealtimeEventBroker({ maxSubscribers: 2, maxSubscribersPerTopic: 1 });
  broker.subscribe({ projectId: "p1", topic: "events", listener() {} });
  assert.throws(() => broker.subscribe({ projectId: "p1", topic: "events", listener() {} }), { code: "TOPIC_SUBSCRIBER_LIMIT" });
  broker.subscribe({ projectId: "p2", topic: "events", listener() {} });
  assert.throws(() => broker.subscribe({ projectId: "p3", topic: "events", listener() {} }), { code: "SUBSCRIBER_LIMIT" });
});

test("isolates listener failures and freezes event data", () => {
  const broker = new RealtimeEventBroker();
  broker.subscribe({ projectId: "p1", topic: "events", listener() { throw new Error("consumer failure"); } });
  let received;
  broker.subscribe({ projectId: "p1", topic: "events", listener(event) { received = event; } });
  const result = broker.publish({ projectId: "p1", topic: "events", payload: { nested: { value: 1 } } });
  assert.equal(result.delivered, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual(broker.getStats(), { closed: false, topics: 1, subscribers: 2, publishedEvents: 1, deliveredEvents: 1, failedDeliveries: 1, durableReplayEnabled: false });
  assert.equal(Object.isFrozen(received.payload.nested), true);
  assert.throws(() => { received.payload.nested.value = 2; }, TypeError);
});

test("contains asynchronous listener rejection without an unhandled rejection", async () => {
  const broker = new RealtimeEventBroker();
  broker.subscribe({
    projectId: "p1",
    topic: "async",
    listener: async () => { throw new Error("consumer failed asynchronously"); }
  });
  const result = broker.publish({ projectId: "p1", topic: "async", payload: { ok: true } });
  assert.equal(result.delivered, 1);
  assert.equal(result.failed, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(broker.getStats().failedDeliveries, 1);
  broker.close();
});

test("rejects invalid and oversized payloads", () => {
  const broker = new RealtimeEventBroker({ maxPayloadBytes: 8 });
  assert.throws(() => broker.publish({ projectId: "p1", topic: "events", payload: { too: "large" } }), { code: "EVENT_TOO_LARGE" });
  const circular = {};
  circular.self = circular;
  assert.throws(() => broker.publish({ projectId: "p1", topic: "events", payload: circular }), { code: "INVALID_EVENT_PAYLOAD" });
  assert.throws(() => broker.publish({ projectId: "p1", topic: "../private", payload: {} }), { code: "INVALID_REALTIME_KEY" });
  assert.throws(() => broker.publish({ projectId: "p1", topic: "events", payload: () => "not JSON" }), { code: "INVALID_EVENT_PAYLOAD" });
  assert.throws(() => broker.publish({ projectId: "p1", topic: "events", payload: Symbol("not JSON") }), { code: "INVALID_EVENT_PAYLOAD" });
});

test("unsubscribe and close are idempotent and closed broker rejects work", () => {
  const broker = new RealtimeEventBroker();
  const unsubscribe = broker.subscribe({ projectId: "p1", topic: "events", listener() {} });
  assert.equal(unsubscribe(), true);
  assert.equal(unsubscribe(), false);
  assert.equal(broker.close(), true);
  assert.equal(broker.close(), false);
  assert.throws(() => broker.publish({ projectId: "p1", topic: "events", payload: {} }), { code: "BROKER_CLOSED" });
  assert.deepEqual(broker.getStats(), { closed: true, topics: 0, subscribers: 0, publishedEvents: 0, deliveredEvents: 0, failedDeliveries: 0, durableReplayEnabled: false });
});


test("shared broker publishes once, receives remote events and replays from the shared store", async () => {
  const sharedEvents = [];
  let receiver;
  const sharedEventStore = {
    async start(listener) { receiver = listener; },
    async publish(event) { sharedEvents.push(event); },
    async listAfter({ projectId, topic, afterEventId = null, limit = 500 }) {
      const start = afterEventId
        ? sharedEvents.findIndex(event => event.id === afterEventId) + 1
        : 0;
      return sharedEvents.filter(event => event.projectId === projectId && event.topic === topic).slice(start, start + limit);
    }
  };
  const broker = new RealtimeEventBroker({ sharedEventStore });
  await sharedEventStore.start(event => broker.receiveSharedEvent(event));
  const received = [];
  broker.subscribe({ projectId: "shared-project", topic: "events", listener: event => received.push(event) });
  const published = await broker.publishAsync({
    projectId: "shared-project", topic: "events", type: "created", payload: { id: "one" }
  });
  assert.equal(sharedEvents.length, 1);
  assert.equal(received.length, 1);
  assert.equal(received[0].id, published.event.id);
  const replay = await broker.replayAsync({ projectId: "shared-project", topic: "events" });
  assert.equal(replay.length, 1);
  assert.equal(replay[0].id, published.event.id);
  const remote = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    projectId: "shared-project", topic: "events", type: "updated",
    payload: { id: "two" }, createdAt: Date.now()
  };
  broker.receiveSharedEvent(remote);
  assert.equal(received.length, 2);
  assert.equal(received[1].id, remote.id);
  assert.equal(broker.getStats().multiInstance, true);
  broker.close();
});
