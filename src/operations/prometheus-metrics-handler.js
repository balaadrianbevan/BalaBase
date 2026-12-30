import { timingSafeEqual } from "node:crypto";

const TOKEN_PATTERN = /^[\\x21-\\x7e]{32,512}$/;

export function createPrometheusMetricsHandler({ registry, token } = {}) {
  if (!registry || typeof registry.toPrometheus !== "function") {
    throw new TypeError("A Prometheus-compatible metrics registry is required.");
  }
  if (token !== undefined && token !== null &&
      (typeof token !== "string" || !TOKEN_PATTERN.test(token))) {
    throw new TypeError("Metrics scrape token must contain 32–512 printable non-space ASCII characters.");
  }
  const enabled = typeof token === "string" && token.length > 0;
  const expected = enabled ? Buffer.from(token, "utf8") : null;

  return function prometheusMetricsHandler(request, response) {
    if (!enabled) {
      response.writeHead(404, { "Cache-Control": "no-store" });
      response.end();
      return;
    }
    if (request.method !== "GET") {
      response.writeHead(405, {
        Allow: "GET",
        "Cache-Control": "no-store"
      });
      response.end();
      return;
    }
    const header = request.headers?.authorization;
    const match = typeof header === "string"
      ? /^Bearer ([\\x21-\\x7e]{32,512})$/.exec(header)
      : null;
    const supplied = match ? Buffer.from(match[1], "utf8") : Buffer.alloc(expected.length);
    const authorized = supplied.length === expected.length &&
      timingSafeEqual(supplied, expected);
    if (!authorized) {
      response.writeHead(404, { "Cache-Control": "no-store" });
      response.end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(registry.toPrometheus());
  };
}
