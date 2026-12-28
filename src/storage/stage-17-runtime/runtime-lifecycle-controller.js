/*
 * BALABASE RUNTIME LIFECYCLE CONTROLLER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RuntimeLifecycleController {
  constructor(options = {}) {
    if (!options.stateManager) {
      throw new TypeError("Runtime state manager is required");
    }

    if (!options.healthProbe) {
      throw new TypeError("Runtime health probe is required");
    }

    this.state = options.stateManager;
    this.health = options.healthProbe;
    this.resources = options.resources ?? [];
    this.started = false;
  }

  async start() {
    if (this.started) {
      return this.state.snapshot();
    }

    this.state.transition("starting");

    try {
      const health = await this.health.inspect();

      if (!health.healthy) {
        throw new Error("Runtime health checks failed");
      }

      this.state.transition("ready");
      this.started = true;

      return this.state.snapshot();
    } catch (error) {
      this.state.transition("failed", error.message);
      throw error;
    }
  }

  async stop() {
    const current = this.state.snapshot().state;

    if (current === "stopped") {
      return this.state.snapshot();
    }

    if (current !== "stopping") {
      this.state.transition("stopping");
    }

    const errors = [];

    for (const resource of [...this.resources].reverse()) {
      if (typeof resource?.close !== "function") {
        continue;
      }

      try {
        await Promise.resolve(resource.close());
      } catch (error) {
        errors.push(error);
      }
    }

    this.started = false;

    if (errors.length > 0) {
      this.state.transition("failed", "One or more resources failed to close");
      throw new AggregateError(errors, "Runtime shutdown failed");
    }

    this.state.transition("stopped");
    return this.state.snapshot();
  }
}
