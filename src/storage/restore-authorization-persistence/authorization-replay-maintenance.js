/*
 * BALABASE AUTHORIZATION REPLAY MAINTENANCE
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationReplayMaintenance {
  constructor(options = {}) {
    if (!options.database || typeof options.database.prepare !== "function") {
      throw new TypeError("SQLite database required");
    }

    this.database = options.database;
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }
  }

  removeExpired() {
    const now = this.clock();

    if (!Number.isSafeInteger(now)) {
      throw new Error("Invalid maintenance clock");
    }

    const result = this.database.prepare(`
      DELETE FROM balabase_restore_authorization_replays
      WHERE expires_at <= ?
    `).run(now);

    return Object.freeze({
      removed: Number(result.changes),
      checkedAt: now
    });
  }
}
