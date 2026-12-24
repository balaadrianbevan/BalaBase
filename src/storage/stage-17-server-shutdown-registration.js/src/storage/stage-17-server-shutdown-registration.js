/*
 * BALABASE STAGE 17 SERVER SHUTDOWN REGISTRATION
 * Version: 1.0.0
 *
 * Registers controlled cleanup with an injected
 * server lifecycle without installing global handlers.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17ServerShutdownRegistration {
  constructor(options = {}) {
    if (
      !options.runtimeLifecycle ||
      typeof options.runtimeLifecycle.close !== "function"
    ) {
      throw new TypeError("Runtime lifecycle is required.");
    }

    this.runtimeLifecycle = options.runtimeLifecycle;
    this.registered = false;
    this.closing = null;
  }

  register(server) {
    if (!server || typeof server.on !== "function") {
      throw new TypeError("Server event interface is required.");
    }

    if (this.registered) {
      throw new Error("Shutdown has already been registered.");
    }

    server.on("close", () => {
      this.close().catch(() => {});
    });

    this.registered = true;

    return true;
  }

  close() {
    if (!this.closing) {
      this.closing = Promise.resolve()
        .then(() => this.runtimeLifecycle.close());
    }

    return this.closing;
  }
}
