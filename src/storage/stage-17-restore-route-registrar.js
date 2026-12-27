/*
 * BALABASE STAGE 17 RESTORE ROUTE REGISTRAR
 * Version: 1.0.0
 *
 * Registers the restore endpoint only after
 * authentication and permission middleware.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreRouteRegistrar {
  constructor(options = {}) {
    if (
      !options.controller ||
      typeof options.controller.handle !== "function"
    ) {
      throw new TypeError("Restore controller is required.");
    }

    if (
      typeof options.authenticationMiddleware !== "function" ||
      typeof options.permissionMiddleware !== "function"
    ) {
      throw new TypeError("Authentication and permission middleware are required.");
    }

    this.controller = options.controller;
    this.authenticationMiddleware =
      options.authenticationMiddleware;
    this.permissionMiddleware =
      options.permissionMiddleware;

    this.path =
      options.path || "/api/database/restore/recovery";
  }

  register(app) {
    if (!app || typeof app.post !== "function") {
      throw new TypeError("Compatible API application is required.");
    }

    app.post(
      this.path,
      this.authenticationMiddleware,
      this.permissionMiddleware,
      this.controller.handle()
    );

    return Object.freeze({
      method: "POST",
      path: this.path,
      registered: true
    });
  }
}
