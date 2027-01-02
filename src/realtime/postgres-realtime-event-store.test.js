import { EventEmitter } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { PostgresRealtimeEventStore } from "./postgres-realtime-event-store.js";

class FakePool {
  constructor() { this.rows = []; this.clients = []; this.sequence = 0; this.ended = false; }
  async query(sql, values = []) {
    if (sql.includes("WHERE sequence > $1 AND sequence <= $2")) {
      const rows = this.rows.filter(row => row.sequence > values[0] && row.sequence <= values[1])
        .sort((a, b) => a.sequence - b.sequence).slice(0, values[2]);
      return { rows };
    }
    if (sql.includes("MAX(sequence)")) {
      return { rows: [{ sequence: this.sequence }] };
    }
    if (sql.includes("WHERE event_id = $1")) {
      // The notification lookup supplies only the event ID, while replay
      // cursor validation supplies event ID + project + topic. Model both
      // query contracts so the fake does not hide cross-project cursor bugs.
      const row = this.rows.find(item => item.event_id === values[0] &&
        (values.length < 2 || item.project_id === values[1]) &&
        (values.length < 3 || item.topic === values[2]));
      return { rows: row ? [row] : [] };
    }
    if (sql.includes("SELECT sequence")) {
      const row = this.rows.find(item => item.event_id === values[0] &&
        item.project_id === values[1] && item.topic === values[2]);
      return { rows: row ? [{ sequence: row.sequence }] : [] };
    }
    if (sql.includes("SELECT event_id")) {
      const rows = this.rows.filter(row => row.project_id === values[0] &&
        row.topic === values[1] && row.sequence > values[2])
        .sort((a, b) => a.sequence - b.sequence).slice(0, values[3]);
      return { rows };
    }
    return { rows: [], rowCount: 0 };
  }
  async connect() {
    const client = new EventEmitter();
    client.listening = false;
    client.pendingNotifications = [];
    client.released = false;
    client.query = async (sql, values = []) => {
      if (sql.startsWith("LISTEN ")) { client.listening = true; return { rows: [] }; }
      if (sql.startsWith("UNLISTEN ")) { client.listening = false; return { rows: [] }; }
      if (sql === "BEGIN" || sql === "ROLLBACK") return { rows: [] };
      if (sql === "COMMIT") {
        for (const notification of client.pendingNotifications.splice(0)) {
          for (const target of this.clients) {
            if (target.listening) target.emit("notification", notification);
          }
        }
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO") && sql.includes("realtime_events")) {
        if (this.rows.some(row => row.event_id === values[0])) {
          const error = new Error("duplicate key"); error.code = "23505"; throw error;
        }
        this.rows.push({
          sequence: ++this.sequence, event_id: values[0], project_id: values[1],
          topic: values[2], event_type: values[3], payload_json: JSON.parse(values[4]),
          created_at: values[5]
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("pg_notify")) {
        client.pendingNotifications.push({ channel: values[0], payload: values[1] });
        return { rows: [] };
      }
      if (sql.includes("SELECT sequence")) {
        const row = this.rows.find(item => item.event_id === values[0] &&
          item.project_id === values[1] && item.topic === values[2]);
        return { rows: row ? [{ sequence: row.sequence }] : [] };
      }
      if (sql.includes("SELECT event_id")) {
        const rows = this.rows.filter(row => row.project_id === values[0] &&
          row.topic === values[1] && row.sequence > values[2])
          .sort((a, b) => a.sequence - b.sequence).slice(0, values[3]);
        return { rows };
      }
      return { rows: [], rowCount: 0 };
    };
    client.release = () => { client.released = true; };
    this.clients.push(client);
    return client;
  }
  async end() { this.ended = true; }
}

const idA = "11111111-1111-4111-8111-111111111111";
const idB = "22222222-2222-4222-8222-222222222222";

test("PostgreSQL realtime store persists events and fans out to other instances only", async () => {
  const pool = new FakePool();
  const first = new PostgresRealtimeEventStore({ pool, instanceId: idA });
  const second = new PostgresRealtimeEventStore({ pool, instanceId: idB });
  const firstReceived = [], secondReceived = [];
  await first.start(event => firstReceived.push(event));
  await second.start(event => secondReceived.push(event));
  const event = {
    id: "33333333-3333-4333-8333-333333333333",
    projectId: "project-a", topic: "orders.created", type: "created",
    payload: { orderId: "order-1" }, createdAt: 1735689600000
  };
  await first.publish(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(firstReceived.length, 0);
  assert.equal(secondReceived.length, 1);
  assert.deepEqual(secondReceived[0], event);
  const replay = await second.listAfter({ projectId: "project-a", topic: "orders.created" });
  assert.deepEqual(replay, [event]);
  assert.deepEqual(await second.listAfter({
    projectId: "project-a", topic: "orders.created", afterEventId: event.id
  }), []);
  await assert.rejects(() => second.listAfter({
    projectId: "another-project", topic: "orders.created", afterEventId: event.id
  }), error => error.code === "REPLAY_CURSOR_NOT_FOUND");
  assert.equal(first.getStats().listening, true);
  assert.equal(first.getStats().retentionLimit, 100000);
  await first.close();
  await second.close();
  assert.equal(pool.ended, false, "the store must not close the shared authentication pool");
  assert.equal(pool.clients.every(client => client.released), true);
});

test("PostgreSQL notification payload stays compact for larger bounded events", async () => {
  const pool = new FakePool();
  const sender = new PostgresRealtimeEventStore({ pool, instanceId: idA, maxPayloadBytes: 64 * 1024 });
  const receiver = new PostgresRealtimeEventStore({ pool, instanceId: idB, maxPayloadBytes: 64 * 1024 });
  const received = [];
  await sender.start(() => {});
  await receiver.start(event => received.push(event));
  const event = {
    id: "66666666-6666-4666-8666-666666666666", projectId: "p",
    topic: "large", type: "created", payload: { content: "x".repeat(12000) }, createdAt: 2
  };
  await sender.publish(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(received.length, 1);
  assert.equal(received[0].payload.content.length, 12000);
  const notification = pool.clients.find(client => client.listening);
  assert.ok(notification);
  await sender.close();
  await receiver.close();
});

test("PostgreSQL realtime store marks a broken LISTEN connection unhealthy", async () => {
  const pool = new FakePool();
  const store = new PostgresRealtimeEventStore({ pool, instanceId: idA });
  await store.start(() => {});
  const listener = pool.clients.find(client => client.listening);
  assert.equal(store.getStats().listening, true);
  listener.emit("error", new Error("connection interrupted"));
  assert.equal(store.getStats().listening, false);
  await store.close();
});

test("PostgreSQL realtime listener reconnects after its LISTEN connection ends", async () => {
  const pool = new FakePool();
  const store = new PostgresRealtimeEventStore({
    pool, instanceId: idA, reconnectDelayMs: 5, reconnectMaxDelayMs: 10
  });
  await store.start(() => {});
  const original = pool.clients[0];
  assert.equal(store.getStats().listening, true);
  original.listening = false;
  original.emit("end");
  assert.equal(store.getStats().listening, false);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(pool.clients.length, 2);
  assert.equal(store.getStats().listening, true);
  await store.close();
  assert.equal(pool.clients[1].released, true);
});

test("PostgreSQL realtime listener catches up events published while disconnected", async () => {
  const pool = new FakePool();
  const sender = new PostgresRealtimeEventStore({ pool, instanceId: idA });
  const receiver = new PostgresRealtimeEventStore({ pool, instanceId: idB, reconnectDelayMs: 5, reconnectMaxDelayMs: 10 });
  const received = [];
  await sender.start(() => {});
  await receiver.start(event => received.push(event.id));
  await new Promise(resolve => setImmediate(resolve));
  const listener = pool.clients.find(client => client.listening && client !== pool.clients[0]);
  assert.ok(listener);
  listener.listening = false;
  listener.emit("end");
  const missedIds = [
    "77777777-7777-4777-8777-777777777777",
    "88888888-8888-4888-8888-888888888888"
  ];
  for (const id of missedIds) {
    await sender.publish({ id, projectId: "project-a", topic: "orders.created", type: "created", payload: { id }, createdAt: Date.now() });
  }
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(receiver.getStats().listening, true);
  assert.deepEqual(received, missedIds);
  await sender.close();
  await receiver.close();
});

test("PostgreSQL realtime listener retries transient reconnect failures with bounded backoff", async () => {
  const pool = new FakePool();
  const connect = pool.connect.bind(pool);
  let failNextReconnect = false;
  pool.connect = async () => {
    if (failNextReconnect) {
      failNextReconnect = false;
      throw new Error("temporary pool connection failure");
    }
    return connect();
  };
  const store = new PostgresRealtimeEventStore({
    pool, instanceId: idA, reconnectDelayMs: 5, reconnectMaxDelayMs: 10
  });
  await store.start(() => {});
  const original = pool.clients[0];
  original.listening = false;
  failNextReconnect = true;
  original.emit("end");
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(pool.clients.length, 2);
  assert.equal(store.getStats().listening, true);
  assert.equal(store.getStats().reconnectAttempts, 0);
  await store.close();
});

test("PostgreSQL realtime listener cancels pending reconnect during shutdown", async () => {
  const pool = new FakePool();
  const store = new PostgresRealtimeEventStore({
    pool, instanceId: idA, reconnectDelayMs: 10, reconnectMaxDelayMs: 10
  });
  await store.start(() => {});
  const original = pool.clients[0];
  original.listening = false;
  original.emit("end");
  assert.equal(store.getStats().reconnectScheduled, true);
  await store.close();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(pool.clients.length, 1);
  assert.equal(store.getStats().reconnectScheduled, false);
  assert.equal(store.getStats().closed, true);
});

test("PostgreSQL realtime store rejects invalid and oversized events", async () => {
  const pool = new FakePool();
  const store = new PostgresRealtimeEventStore({
    pool, instanceId: idA, maxPayloadBytes: 16
  });
  await assert.rejects(() => store.publish({
    id: "not-a-uuid", projectId: "p", topic: "events", type: "created",
    payload: null, createdAt: 1
  }), error => error.code === "INVALID_EVENT");
  await assert.rejects(() => store.publish({
    id: "44444444-4444-4444-8444-444444444444", projectId: "p",
    topic: "events", type: "created", payload: { value: "too large" }, createdAt: 1
  }), error => error.code === "EVENT_TOO_LARGE");
  await store.close();
});

test("PostgreSQL realtime store maps duplicate event IDs to a stable error", async () => {
  const pool = new FakePool();
  const store = new PostgresRealtimeEventStore({ pool, instanceId: idA });
  const event = {
    id: "55555555-5555-4555-8555-555555555555", projectId: "p",
    topic: "events", type: "created", payload: null, createdAt: 1
  };
  await store.publish(event);
  await assert.rejects(() => store.publish(event), error => error.code === "DUPLICATE_EVENT");
  await store.close();
});
