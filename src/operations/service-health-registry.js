/*
 * BALABASE SERVICE HEALTH REGISTRY
 * Cross-phase liveness and readiness foundation.
 * FOR THE GLORY OF YAHUAH
 */

const DEFAULT_TIMEOUT_MS = 1500;
const MAX_TIMEOUT_MS = 30000;
const SERVICE_NAME = /^[a-z][a-z0-9._-]{0,63}$/;

function validateTimeout(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMEOUT_MS) {
    throw new TypeError("Health check timeout must be an integer from 1 to 30000 ms.");
  }
  return value;
}

function isHealthyResult(result) {
  if (result === true) return true;
  if (!result || typeof result !== "object") return false;

  // An explicit health decision takes precedence over secondary connection
  // metadata. A service must not become ready merely because one subordinate
  // connection succeeded when its own health result is explicitly false.
  for (const key of ["healthy", "success", "connected"]) {
    if (typeof result[key] === "boolean") return result[key];
  }
  return false;
}

export class ServiceHealthRegistry {
  #services = new Map();
  #clock;

  constructor(options = {}) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.timeoutMs = validateTimeout(timeoutMs);
    this.#clock = options.clock ?? Date.now;
    if (typeof this.#clock !== "function") {
      throw new TypeError("A clock function is required.");
    }
  }

  register(name, check, options = {}) {
    if (typeof name !== "string" || !SERVICE_NAME.test(name)) {
      throw new TypeError("Health service name is invalid.");
    }
    if (typeof check !== "function") {
      throw new TypeError("A health check function is required.");
    }
    if (this.#services.has(name)) {
      throw new Error("Health service is already registered.");
    }

    const timeoutMs = validateTimeout(options.timeoutMs ?? this.timeoutMs);
    const critical = options.critical !== false;
    const entry = Object.freeze({ name, check, timeoutMs, critical });
    this.#services.set(name, entry);

    let registered = true;
    return () => {
      if (!registered) return false;
      registered = false;
      return this.#services.delete(name);
    };
  }

  get size() {
    return this.#services.size;
  }

  async inspect() {
    const startedAt = this.#clock();
    const services = await Promise.all(
      [...this.#services.values()].map(async entry => {
        const checkStartedAt = this.#clock();
        let timer;
        let status = "error";
        let healthy = false;
        const controller = new AbortController();

        try {
          const result = await Promise.race([
            Promise.resolve().then(() => entry.check(controller.signal)),
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                const error = new Error("Health check timed out.");
                error.code = "HEALTH_CHECK_TIMEOUT";
                reject(error);
                controller.abort(error);
              }, entry.timeoutMs);
            })
          ]);
          healthy = isHealthyResult(result);
          status = healthy ? "healthy" : "unhealthy";
        } catch (error) {
          status = error?.code === "HEALTH_CHECK_TIMEOUT" ? "timeout" : "error";
        } finally {
          if (timer) clearTimeout(timer);
        }

        return Object.freeze({
          name: entry.name,
          critical: entry.critical,
          healthy,
          status,
          latencyMs: Math.max(0, this.#clock() - checkStartedAt)
        });
      })
    );

    const healthy = services.every(service =>
      !service.critical || service.healthy
    );

    return Object.freeze({
      healthy,
      status: healthy ? "ready" : "degraded",
      checkedAt: new Date(startedAt).toISOString(),
      durationMs: Math.max(0, this.#clock() - startedAt),
      services: Object.freeze(services)
    });
  }
}
