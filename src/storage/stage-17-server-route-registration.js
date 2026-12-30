/*
 * BALABASE STAGE 17 SERVER ROUTE REGISTRATION
 * Version: 1.0.0
 *
 * Registers restore routes with explicit security
 * middleware ordering and duplicate protection.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17ServerRouteRegistration {
  constructor(options = {}) {
    this.path = options.path || "/api/database/restore/recovery";

    for (const name of [
      "authenticationMiddleware",
      "readinessMiddleware",
      "permissionMiddleware",
      "controller"
    ]) {
      const value = options[name];

      if (typeof value !== "function") {
        throw new TypeError(`${name} must be a function.`);
      }
    }

    this.authenticationMiddleware = options.authenticationMiddleware;
    this.readinessMiddleware = options.readinessMiddleware;
    this.permissionMiddleware = options.permissionMiddleware;
    this.controller = options.controller;

    this.registeredApps = new WeakSet();
  }

  register(app) {
    if (!app || typeof app.post !== "function") {
      throw new TypeError("Compatible API application is required.");
    }

    if (this.registeredApps.has(app)) {
      throw new Error("Restore route is already registered.");
    }

    app.post(
      this.path,
      this.authenticationMiddleware,
      this.readinessMiddleware,
      this.permissionMiddleware,
      this.controller
    );

    this.registeredApps.add(app);

    return Object.freeze({
      method: "POST",
      path: this.path,
      middlewareOrder: Object.freeze([
        "authentication",
        "readiness",
        "permission",
        "controller"
      ])
    });
  }
}
