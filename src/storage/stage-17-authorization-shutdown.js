/*
 * BALABASE AUTHORIZATION SHUTDOWN
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationShutdown {
  constructor(options = {}) {
    this.components = options.components ?? [];
    this.closed = false;
    this.closing = null;

    if (!Array.isArray(this.components)) {
      throw new TypeError("Components must be an array");
    }

    for (const component of this.components) {
      if (
        !component ||
        typeof component.close !== "function"
      ) {
        throw new TypeError(
          "Every shutdown component must expose close()"
        );
      }
    }
  }

  close() {
    if (this.closed) {
      return Promise.resolve(true);
    }

    if (this.closing) {
      return this.closing;
    }

    this.closing = this.performClose();
    return this.closing;
  }

  async performClose() {
    const errors = [];

    for (const component of [...this.components].reverse()) {
      try {
        await component.close();
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length > 0) {
      this.closing = null;

      throw new AggregateError(
        errors,
        "Authorization shutdown encountered errors"
      );
    }

    this.closed = true;
    return true;
  }

  isClosed() {
    return this.closed;
  }
}
