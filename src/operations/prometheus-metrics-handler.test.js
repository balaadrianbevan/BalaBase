import test from "node:test";
import assert from "node:assert/strict";
import { createPrometheusMetricsHandler } from "./prometheus-metrics-handler.js";

function responseRecorder() {
  return {
    status: 0, headers: {}, body: "",
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; },
    end(body = "") { this.body = body; }
  };
}
const token = "test-only-token-that-is-at-least-32-chars";

test("serves Prometheus exposition only to a valid bearer token", () => {
  const handler = createPrometheusMetricsHandler({
    registry: { toPrometheus: () => "balabase_up 1\n" },
    token
  });
  const response = responseRecorder();
  handler({ method: "GET", headers: { authorization: `Bearer ${token}` } }, response);
  assert.equal(response.status, 200);
  assert.equal(response.headers["Content-Type"], "text/plain; version=0.0.4; charset=utf-8");
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.equal(response.body, "balabase_up 1\n");
});

test("conceals the scrape endpoint when disabled or unauthorized", () => {
  const registry = { toPrometheus: () => "balabase_up 1\n" };
  const disabled = responseRecorder();
  createPrometheusMetricsHandler({ registry })(
    { method: "GET", headers: {} }, disabled
  );
  assert.equal(disabled.status, 404);
  const denied = responseRecorder();
  createPrometheusMetricsHandler({ registry, token })(
    { method: "GET", headers: { authorization: "Bearer wrong" } }, denied
  );
  assert.equal(denied.status, 404);
});

test("rejects invalid tokens and non-GET requests", () => {
  const registry = { toPrometheus: () => "balabase_up 1\n" };
  assert.throws(() => createPrometheusMetricsHandler({ registry, token: "short" }), TypeError);
  const response = responseRecorder();
  createPrometheusMetricsHandler({ registry, token })(
    { method: "POST", headers: { authorization: `Bearer ${token}` } }, response
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.Allow, "GET");
});
