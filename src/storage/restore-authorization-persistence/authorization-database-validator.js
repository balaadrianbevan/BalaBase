/*
 * BALABASE AUTHORIZATION DATABASE VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationDatabaseValidator {
  static validate(database) {
    if (
      !database ||
      typeof database.exec !== "function" ||
      typeof database.prepare !== "function"
    ) {
      throw new TypeError("Compatible SQLite database required");
    }

    const result = database.prepare("PRAGMA foreign_keys").get();

    if (result && Number(result.foreign_keys) !== 1) {
      throw new Error("SQLite foreign key enforcement is disabled");
    }

    return true;
  }

  static assertOpen(database) {
    this.validate(database);

    try {
      database.prepare("SELECT 1 AS ready").get();
    } catch {
      throw new Error("Authorization database is unavailable");
    }

    return true;
  }
}
