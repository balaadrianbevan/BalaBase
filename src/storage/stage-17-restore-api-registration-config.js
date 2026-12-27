/*
 * BALABASE STAGE 17 RESTORE API REGISTRATION CONFIG
 * Version: 1.0.0
 *
 * Validates restore endpoint registration settings.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestoreApiRegistrationConfig {
  constructor(options = {}) {
    this.method = options.method || "POST";
    this.path = options.path || "/api/database/restore/recovery";
    this.permission = options.permission || "database:restore";
  }

  validate() {
    if (this.method !== "POST") {
      throw new Error("Restore endpoint must use POST.");
    }

    if (
      typeof this.path !== "string" ||
      !this.path.startsWith("/") ||
      this.path.includes("?") ||
      this.path.includes("#")
    ) {
      throw new Error("Invalid restore endpoint path.");
    }

    if (this.permission !== "database:restore") {
      throw new Error("Unexpected restore permission.");
    }

    return Object.freeze({
      method: this.method,
      path: this.path,
      permission: this.permission
    });
  }
}
