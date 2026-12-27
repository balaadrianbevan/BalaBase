/*
 * BALABASE RESTORE SERVER REGISTRATION
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreServerRegistration {
  constructor(options = {}) {
    if (typeof options.handle !== "function") {
      throw new TypeError("Restore request handler is required");
    }

    this.handleRestore = options.handle;
    this.registered = false;
  }

  async handle(request, response) {
    if (!this.registered) {
      return false;
    }

    return this.handleRestore(request, response);
  }

  register() {
    if (this.registered) {
      throw new Error("Restore route is already registered");
    }

    this.registered = true;
    return this;
  }

  unregister() {
    this.registered = false;
  }
}
