/*
 * BALABASE RESTORE AUTHORIZATION RUNTIME SHUTDOWN
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreAuthorizationRuntimeShutdown {
  constructor({ runtime, closeDatabase = false } = {}) {
    if (!runtime?.state) {
      throw new TypeError("A valid runtime is required.");
    }

    this.runtime = runtime;
    this.closeDatabase = closeDatabase;
    this.shutdownPromise = null;
  }

  shutdown() {
    if (this.shutdownPromise) return this.shutdownPromise;

    this.shutdownPromise = this.#performShutdown();
    return this.shutdownPromise;
  }

  async #performShutdown() {
    const current = this.runtime.state.snapshot().state;

    if (current === "stopped") return;

    if (current === "created") {
      this.runtime.state.transition("stopped");
      return;
    }

    if (current !== "stopping") {
      this.runtime.state.transition("stopping");
    }

    try {
      if (this.closeDatabase) {
        const database = this.runtime.persistence?.database;

        if (database && typeof database.close === "function") {
          database.close();
        }
      }

      this.runtime.state.transition("stopped");
    } catch (error) {
      this.runtime.state.transition("failed", error.message);
      throw error;
    }
  }
}