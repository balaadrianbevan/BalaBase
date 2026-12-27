/*
 * BALABASE RESTORE SHUTDOWN CONTROLLER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreShutdownController {
  constructor(options = {}) {
    if (typeof options.close !== "function") {
      throw new TypeError("Restore close function is required");
    }

    this.closeRuntime = options.close;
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
      .then(() => this.closeRuntime())
      .then(() => {
        this.closed = true;
      })
      .finally(() => {
        this.closing = null;
      });

    return this.closing;
  }
}
