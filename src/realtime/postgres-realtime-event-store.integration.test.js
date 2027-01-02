import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { PostgresRealtimeEventStore } from "./postgres-realtime-event-store.js";

const connectionString = process.env.BALABASE_TEST_POSTGRES_URL;
const enabled = process.env.CI === "true" &&
  typeof connectionString === "string" && connectionString.length > 0;

test("real PostgreSQL persists, notifies and replays scoped realtime events across instances",
  { skip: enabled ? false : "Disposable CI PostgreSQL database is not enabled." },
  async t => {
    const parsed = new URL(connectionString);
    if (decodeURIComponent(parsed.pathname) !== "/balabase_test" ||
        !["localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new Error("Only the disposable local CI PostgreSQL database is permitted.");
    }
    const pool = new Pool({ connectionString, max: 6, connectionTimeoutMillis: 5000 });
    const first = new PostgresRealtimeEventStore({ pool, instanceId: randomUUID() });
    const second = new PostgresRealtimeEventStore({ pool, instanceId: randomUUID() });
    const projectId = "realtime-ci-" + randomUUID();
    const topic = "integration.events";
    const firstReceived = [];
    let resolveRemote;
    const remoteDelivery = new Promise((resolve, reject) => {
      resolveRemote = resolve;
      const timer = setTimeout(() => reject(new Error("Remote PostgreSQL notification was not delivered.")), 5000);
      timer.unref?.();
    });
    t.after(async () => {
      await first.close().catch(() => {});
      await second.close().catch(() => {});
      await pool.query('DELETE FROM "balabase_realtime"."realtime_events" WHERE project_id = $1', [projectId]).catch(() => {});
      await pool.end();
    });
    await first.start(event => firstReceived.push(event));
    await second.start(event => resolveRemote(event));
    const event = {
      id: randomUUID(), projectId, topic, type: "created",
      payload: { content: "x".repeat(12000) }, createdAt: Date.now()
    };
    await first.publish(event);
    const delivered = await remoteDelivery;
    assert.deepEqual(firstReceived, []);
    assert.equal(delivered.id, event.id);
    assert.equal(delivered.payload.content.length, 12000);
    const replay = await second.listAfter({ projectId, topic });
    assert.deepEqual(replay, [event]);
    assert.deepEqual(await second.listAfter({ projectId, topic, afterEventId: event.id }), []);
    await assert.rejects(
      () => second.listAfter({ projectId: projectId + "-other", topic, afterEventId: event.id }),
      error => error.code === "REPLAY_CURSOR_NOT_FOUND"
    );
    assert.equal(first.getStats().listening, true);
    assert.equal(second.getStats().listening, true);
  }
);
