import test from "node:test";
import assert from "node:assert/strict";
import { RequestMetricsRegistry } from "./request-metrics-registry.js";

test("aggregates request status and latency without retaining raw paths", () => {
  const metrics = new RequestMetricsRegistry({ clock: () => 1000 });
  metrics.record({ method: "GET", pathname: "/api/database/projects/private-id/collections?secret=x", statusCode: 200, durationMs: 12 });
  metrics.record({ method: "POST", pathname: "/api/database/projects/other-id/collections", statusCode: 503, durationMs: 1500 });
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.series.length, 2);
  assert.equal(snapshot.series[0].route, "/api/database/*");
  assert.equal(JSON.stringify(snapshot).includes("private-id"), false);
  assert.equal(JSON.stringify(snapshot).includes("secret"), false);
  assert.equal(snapshot.series[1].errors, 1);
  assert.equal(snapshot.series[1].status["5xx"], 1);
  assert.equal(snapshot.series[1].latencyBuckets["5000"], 1);
});

test("bounds metric cardinality and normalizes unknown methods/routes", () => {
  const metrics = new RequestMetricsRegistry({ maxSeries: 1 });
  assert.equal(metrics.record({ method: "GET", pathname: "/health", statusCode: 200, durationMs: 1 }), true);
  assert.equal(metrics.record({ method: "TRACE", pathname: "/anything/1", statusCode: 404, durationMs: 2 }), false);
  assert.equal(metrics.snapshot().droppedSeries, 1);
  assert.equal(metrics.snapshot().series[0].method, "GET");
});

test("rejects invalid observations and supports reset", () => {
  const metrics = new RequestMetricsRegistry();
  assert.throws(() => metrics.record({ method: "GET", pathname: "/", statusCode: 700, durationMs: 1 }), TypeError);
  metrics.record({ method: "GET", pathname: "/", statusCode: 204, durationMs: 0 });
  metrics.reset();
  assert.equal(metrics.snapshot().series.length, 0);
});
