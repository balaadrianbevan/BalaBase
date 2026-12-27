/*
 * BALABASE RESTORE SHUTDOWN REGISTRATION
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreShutdownRegistration {
  constructor(options = {}) {
    if (typeof options.close !== "function") {
      throw new TypeError("Restore close function is required");
    }

    this.closeResource = options.close;
    this.closed = false;
    this.closing = null;
  }

  close() {
    if (this.closed) {
      return Promise.resolve();
    }

    if (this.closing) {
      return this.closing;
    }

    this.closing = Promise.resolve()
      .then(() => this.closeResource())
      .then(() => {
        this.closed = true;
      })
      .finally(() => {
        this.closing = null;
      });

    return this.closing;
  }

  register(server) {
    if (!server || typeof server.once !== "function") {
      throw new TypeError("Valid HTTP server required");
    }

    server.once("close", () => {
      void this.close().catch((error) => {
        process.emitWarning(
          `Restore runtime shutdown failed: ${error.message}`
        );
      });
    });

    return this;
  }
}
