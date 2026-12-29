export class SecurityAuditAnchorRuntime {
  constructor({ coordinator, auditStore, intervalMs = 60000, logger = null, clock = () => Date.now() } = {}) {
    if (!coordinator || typeof coordinator.anchorLatest !== "function" ||
        typeof coordinator.verifyAnchoredHistory !== "function") {
      throw new TypeError("A valid security audit anchor coordinator is required.");
    }
    if (!auditStore || typeof auditStore.getLatestCheckpoint !== "function") {
      throw new TypeError("A valid security audit store is required.");
    }
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 60000 || intervalMs > 86400000) {
      throw new RangeError("Audit anchor interval must be between 60000 and 86400000 milliseconds.");
    }
    if (typeof clock !== "function") {
      throw new TypeError("A valid audit anchor clock is required.");
    }
    this.coordinator = coordinator;
    this.auditStore = auditStore;
    this.intervalMs = intervalMs;
    this.clock = clock;
    this.logger = logger && typeof logger.error === "function" ? logger : null;
    this.timer = null;
    this.inFlight = null;
    this.closed = false;
    this.lastAttemptAt = null;
    this.lastSuccessAt = null;
    this.lastErrorCode = null;
  }

  async runNow() {
    if (this.closed) throw new Error("Security audit anchor runtime is closed.");
    if (this.inFlight) return this.inFlight;

    this.lastAttemptAt = this.clock();
    this.inFlight = (async () => {
      try {
        const result = await this.coordinator.anchorLatest();
        this.lastErrorCode = null;
        if (result.anchored) this.lastSuccessAt = this.clock();
        return result;
      } catch (error) {
        this.lastErrorCode = error?.code || "SECURITY_AUDIT_ANCHOR_FAILED";
        try { this.logger?.error("BalaBase security audit anchoring failed:", this.lastErrorCode); } catch {}
        throw error;
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  start() {
    if (this.closed) throw new Error("Security audit anchor runtime is closed.");
    if (this.timer) return false;
    this.timer = setInterval(() => {
      this.runNow().catch(() => {});
    }, this.intervalMs);
    this.timer.unref?.();
    this.runNow().catch(() => {});
    return true;
  }

  async check() {
    if (this.closed) {
      return { configured: true, healthy: false, reason: "ANCHOR_RUNTIME_CLOSED" };
    }
    const latest = this.auditStore.getLatestCheckpoint();
    try {
      const result = await this.coordinator.verifyAnchoredHistory();
      if (!latest && result.reason === "NO_EXTERNAL_ANCHOR") {
        return {
          configured: true,
          healthy: true,
          anchored: false,
          reason: "NO_AUDIT_EVENTS",
          lastAttemptAt: this.lastAttemptAt,
          lastSuccessAt: this.lastSuccessAt,
          lastErrorCode: this.lastErrorCode
        };
      }
      if (!latest) {
        return {
          configured: true,
          healthy: false,
          ...result,
          lastAttemptAt: this.lastAttemptAt,
          lastSuccessAt: this.lastSuccessAt,
          lastErrorCode: this.lastErrorCode
        };
      }
      const anchorIsRecent = Number.isFinite(this.lastSuccessAt) &&
        this.clock() - this.lastSuccessAt <= this.intervalMs * 2;
      return {
        configured: true,
        healthy: result.valid === true &&
          (result.unanchoredEvents === 0 || anchorIsRecent),
        ...result,
        lastAttemptAt: this.lastAttemptAt,
        lastSuccessAt: this.lastSuccessAt,
        lastErrorCode: this.lastErrorCode
      };
    } catch {
      return {
        configured: true,
        healthy: false,
        reason: "ANCHOR_PROVIDER_UNAVAILABLE",
        lastAttemptAt: this.lastAttemptAt,
        lastSuccessAt: this.lastSuccessAt,
        lastErrorCode: this.lastErrorCode
      };
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.inFlight) {
      try { await this.inFlight; } catch {}
    }
  }
}
