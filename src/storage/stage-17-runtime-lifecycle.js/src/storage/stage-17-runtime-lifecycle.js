/*
 * BALABASE STAGE 17 RUNTIME LIFECYCLE
 * Version: 1.0.0
 *
 * Coordinates startup and shutdown of
 * authorization runtime dependencies.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RuntimeLifecycle {
  constructor(options = {}) {
    this.resources = Array.isArray(options.resources)
      ? [...options.resources]
      : [];

    this.started = false;
    this.stopped = false;
  }

  async start() {
    if (this.started) {
      return;
    }

    if (this.stopped) {
      throw new Error("Stopped runtime cannot be restarted.");
    }

    const startedResources = [];

    try {
      for (const resource of this.resources) {
        if (typeof resource.start === "function") {
          await resource.start();
        }

        startedResources.push(resource);
      }

      this.started = true;
    } catch (error) {
      for (const resource of startedResources.reverse()) {
        if (typeof resource.close === "function") {
          await resource.close().catch(() => {});
        }
      }

      throw error;
    }
  }

  async close() {
    if (this.stopped) {
      return;
    }

    const errors = [];

    for (const resource of [...this.resources].reverse()) {
      if (typeof resource.close !== "function") {
        continue;
      }

      try {
        await resource.close();
      } catch (error) {
        errors.push(error);
      }
    }

    this.stopped = true;

    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        "One or more Stage 17 resources failed to close."
      );
    }
  }
}
