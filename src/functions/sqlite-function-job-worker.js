/*
 * BALABASE SAFE FUNCTION JOB WORKER
 * Executes only explicitly registered trusted handlers; never evaluates customer code.
 * Durable claims use queue leases and retry state.
 * FOR THE GLORY OF YAHUAH
 */

const FUNCTION_NAME = /^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/;

export class FunctionJobWorkerError extends Error {
  constructor(message, code = "FUNCTION_WORKER_ERROR") {
    super(message);
    this.name = "FunctionJobWorkerError";
    this.code = code;
  }
}

export class SQLiteFunctionJobWorker {
  constructor({
    queue, handlers, workerId = "balabase-web-worker",
    pollIntervalMs = 1500, leaseMs = 30000, handlerTimeoutMs = 20000,
    retryBaseDelayMs = 1000, retryMaxDelayMs = 60000,
    clock = Date.now, onJobEvent = null
  } = {}) {
    if (!queue || typeof queue.claim !== "function" ||
        typeof queue.complete !== "function" || typeof queue.fail !== "function" ||
        typeof queue.get !== "function") {
      throw new FunctionJobWorkerError("A durable function job queue is required.", "INVALID_QUEUE");
    }
    if (!handlers || typeof handlers !== "object" || Array.isArray(handlers)) {
      throw new FunctionJobWorkerError("A trusted function handler registry is required.", "INVALID_HANDLERS");
    }
    const entries = Object.entries(handlers);
    if (!entries.length || entries.length > 100 ||
        entries.some(([name, handler]) => !FUNCTION_NAME.test(name) || typeof handler !== "function")) {
      throw new FunctionJobWorkerError("The trusted function handler registry is invalid.", "INVALID_HANDLERS");
    }
    for (const [name, value] of Object.entries({
      pollIntervalMs, leaseMs, handlerTimeoutMs, retryBaseDelayMs, retryMaxDelayMs
    })) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new FunctionJobWorkerError("Worker timing configuration is invalid.", "INVALID_WORKER_CONFIG");
      }
    }
    if (pollIntervalMs < 100 || pollIntervalMs > 30000 ||
        leaseMs < 1000 || leaseMs > 300000 ||
        handlerTimeoutMs < 100 || handlerTimeoutMs >= leaseMs ||
        retryBaseDelayMs > 86400000 || retryMaxDelayMs > 86400000 ||
        retryMaxDelayMs < retryBaseDelayMs ||
        typeof workerId !== "string" || !workerId.trim() || workerId.length > 128 ||
        typeof clock !== "function" ||
        (onJobEvent !== null && typeof onJobEvent !== "function")) {
      throw new FunctionJobWorkerError("Worker configuration is invalid.", "INVALID_WORKER_CONFIG");
    }
    this.queue = queue;
    this.handlers = new Map(entries);
    this.functionNames = Object.freeze(entries.map(([name]) => name));
    this.workerId = workerId;
    this.pollIntervalMs = pollIntervalMs;
    this.leaseMs = leaseMs;
    this.handlerTimeoutMs = handlerTimeoutMs;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.retryMaxDelayMs = retryMaxDelayMs;
    this.clock = clock;
    this.onJobEvent = onJobEvent;
    this.running = false;
    this.timer = null;
    this.active = null;
    this.stats = { claimed: 0, succeeded: 0, retried: 0, failed: 0, lastJobAt: null };
  }

  async emitJobEvent(job) {
    if (!job || !this.onJobEvent) return;
    try { await this.onJobEvent(job); } catch {}
  }

  async pollOnce() {
    const now = this.clock();
    const claimed = this.queue.claim({
      workerId: this.workerId,
      now,
      leaseMs: this.leaseMs,
      functionNames: this.functionNames
    });
    if (!claimed) return Object.freeze({ claimed: false });
    this.stats.claimed++;
    const { leaseToken, ...publicJob } = claimed;
    const controller = new AbortController();
    let timer;
    let timedOut = false;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          const error = new FunctionJobWorkerError("Function handler exceeded its execution time limit.", "FUNCTION_TIMEOUT");
          controller.abort(error);
          reject(error);
        }, this.handlerTimeoutMs);
        timer.unref?.();
      });
      const result = await Promise.race([
        Promise.resolve().then(() => this.handlers.get(claimed.functionName)(
          Object.freeze(publicJob),
          Object.freeze({ signal: controller.signal })
        )),
        timeout
      ]);
      if (controller.signal.aborted) throw new FunctionJobWorkerError("Function handler was cancelled.", "FUNCTION_CANCELLED");
      const completed = this.queue.complete({
        id: claimed.id, leaseToken, result, now: this.clock()
      });
      if (!completed) return Object.freeze({ claimed: true, completed: false, staleLease: true });
      this.stats.succeeded++;
      this.stats.lastJobAt = this.clock();
      await this.emitJobEvent(this.queue.get(claimed.id));
      return Object.freeze({ claimed: true, completed: true, jobId: claimed.id });
    } catch (error) {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,80}$/.test(error.code)
        ? error.code : (timedOut ? "FUNCTION_TIMEOUT" : "FUNCTION_EXECUTION_FAILED");
      const delay = Math.min(
        this.retryMaxDelayMs,
        this.retryBaseDelayMs * (2 ** Math.max(0, claimed.attempts - 1))
      );
      const failed = this.queue.fail({
        id: claimed.id, leaseToken, errorCode: code,
        retryDelayMs: delay, now: this.clock()
      });
      if (failed) {
        const job = this.queue.get(claimed.id);
        if (job?.status === "queued") this.stats.retried++;
        else this.stats.failed++;
        this.stats.lastJobAt = this.clock();
        await this.emitJobEvent(job);
      }
      return Object.freeze({ claimed: true, completed: false, errorCode: code, updated: failed });
    } finally {
      clearTimeout(timer);
    }
  }

  schedule(delay = this.pollIntervalMs) {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      this.active = this.pollOnce();
      try { await this.active; } catch {}
      finally {
        this.active = null;
        this.schedule();
      }
    }, delay);
    this.timer.unref?.();
  }

  start() {
    if (this.running) return false;
    this.running = true;
    this.schedule(0);
    return true;
  }

  async stop() {
    if (!this.running && !this.active && !this.timer) return false;
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.active) {
      try { await this.active; } catch {}
    }
    return true;
  }

  getStatus() {
    return Object.freeze({
      running: this.running,
      registeredFunctions: this.functionNames,
      ...this.stats
    });
  }
}
