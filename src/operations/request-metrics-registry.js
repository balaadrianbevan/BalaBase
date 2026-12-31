/*
 * BALABASE LOW-CARDINALITY REQUEST METRICS
 * In-memory operational counters; stores no query strings, identities or payloads.
 * Prometheus exposition is generated from bounded labels only.
 * FOR THE GLORY OF YAHUAH
 */
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const BUCKETS = Object.freeze([5, 10, 25, 50, 100, 250, 500, 1000, 5000]);
function routeLabel(pathname) {
  if (pathname === "/health") return "/health";
  if (pathname === "/api/projects") return "/api/projects";
  if (pathname.startsWith("/api/projects/")) return "/api/projects/:id";
  if (/^\/api\/database\/projects\/[^/]+\/restore$/.test(pathname)) return "/api/database/projects/:id/restore";
  if (pathname.startsWith("/api/auth/")) return "/api/auth/*";
  if (pathname.startsWith("/api/database/")) return "/api/database/*";
  if (pathname.startsWith("/api/storage/")) return "/api/storage/*";
  if (pathname.startsWith("/api/realtime/")) return "/api/realtime/*";
  if (pathname.startsWith("/api/functions/")) return "/api/functions/*";
  if (pathname.startsWith("/api/ai/")) return "/api/ai/*";
  if (pathname.startsWith("/api/v")) return "/api/v*";
  return "/other";
}
function metricLabels(method, route, extra = "") {
  const base = `method="${method}",route="${route}"`;
  return extra ? `{${base},${extra}}` : `{${base}}`;
}
export class RequestMetricsRegistry {
  constructor({ maxSeries = 64, clock = Date.now } = {}) {
    if (!Number.isSafeInteger(maxSeries) || maxSeries < 1 || maxSeries > 512 || typeof clock !== "function") {
      throw new TypeError("Invalid request metrics configuration.");
    }
    this.maxSeries = maxSeries;
    this.clock = clock;
    this.series = new Map();
    this.droppedSeries = 0;
  }
  record({ method, pathname, statusCode, durationMs } = {}) {
    const cleanMethod = METHODS.has(method) ? method : "OTHER";
    const rawPath = typeof pathname === "string" ? pathname : ""; 
    const boundedPath = rawPath.split(/[?#]/, 1)[0];
    const route = routeLabel(boundedPath);
    if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599 ||
        !Number.isFinite(durationMs) || durationMs < 0) {
      throw new TypeError("Invalid request metric observation.");
    }
    const key = `${cleanMethod} ${route}`;
    let entry = this.series.get(key);
    if (!entry) {
      if (this.series.size >= this.maxSeries) {
        this.droppedSeries++;
        return false;
      }
      entry = { method: cleanMethod, route, requests: 0, errors: 0, totalDurationMs: 0, maxDurationMs: 0, status: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, other: 0 }, latencyBuckets: Object.fromEntries(BUCKETS.map(v => [String(v), 0])) };
      this.series.set(key, entry);
    }
    entry.requests++;
    if (statusCode >= 500) entry.errors++;
    entry.totalDurationMs += durationMs;
    entry.maxDurationMs = Math.max(entry.maxDurationMs, durationMs);
    const family = `${Math.floor(statusCode / 100)}xx`;
    if (Object.hasOwn(entry.status, family)) entry.status[family]++;
    else entry.status.other++;
    for (const bucket of BUCKETS) if (durationMs <= bucket) entry.latencyBuckets[String(bucket)]++;
    return true;
  }
  snapshot() {
    return Object.freeze({
      collectedAt: new Date(this.clock()).toISOString(),
      series: Object.freeze([...this.series.values()].map(entry => Object.freeze({
        ...entry,
        averageDurationMs: entry.requests ? entry.totalDurationMs / entry.requests : 0,
        status: Object.freeze({ ...entry.status }),
        latencyBuckets: Object.freeze({ ...entry.latencyBuckets })
      }))),
      droppedSeries: this.droppedSeries
    });
  }
  toPrometheus() {
    const lines = [
      "# HELP balabase_http_requests_total Total completed HTTP requests.",
      "# TYPE balabase_http_requests_total counter",
      "# HELP balabase_http_responses_total Completed HTTP responses by status class.",
      "# TYPE balabase_http_responses_total counter",
      "# HELP balabase_http_request_duration_ms HTTP request duration in milliseconds.",
      "# TYPE balabase_http_request_duration_ms histogram",
      "# HELP balabase_http_metrics_dropped_series_total Metric series rejected by the cardinality limit.",
      "# TYPE balabase_http_metrics_dropped_series_total counter"
    ];
    for (const entry of this.series.values()) {
      const labels = metricLabels(entry.method, entry.route);
      lines.push(`balabase_http_requests_total${labels} ${entry.requests}`);
      for (const [statusClass, count] of Object.entries(entry.status)) {
        lines.push(`balabase_http_responses_total${metricLabels(entry.method, entry.route, `status_class="${statusClass}"`)} ${count}`);
      }
      for (const bucket of BUCKETS) {
        lines.push(`balabase_http_request_duration_ms_bucket${metricLabels(entry.method, entry.route, `le="${bucket}"`)} ${entry.latencyBuckets[String(bucket)]}`);
      }
      lines.push(`balabase_http_request_duration_ms_bucket${metricLabels(entry.method, entry.route, 'le="+Inf"')} ${entry.requests}`);
      lines.push(`balabase_http_request_duration_ms_sum${labels} ${entry.totalDurationMs}`);
      lines.push(`balabase_http_request_duration_ms_count${labels} ${entry.requests}`);
    }
    lines.push(`balabase_http_metrics_dropped_series_total ${this.droppedSeries}`);
    return `${lines.join("\n")}\n`;
  }
  reset() { this.series.clear(); this.droppedSeries = 0; }
}
