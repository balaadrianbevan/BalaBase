/*
 * BALABASE AUTHORIZATION SQLITE TRANSACTION
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationSQLiteTransaction {
  constructor(database) {
    if (!database || typeof database.exec !== "function") {
      throw new TypeError("SQLite database required");
    }

    this.database = database;
  }

  run(operation) {
    if (typeof operation !== "function") {
      throw new TypeError("Transaction operation required");
    }

    this.database.exec("BEGIN IMMEDIATE");

    try {
      const result = operation(this.database);

      if (result && typeof result.then === "function") {
        throw new TypeError("SQLite transaction operation must be synchronous");
      }

      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        throw new Error(
          `Transaction failed and rollback could not be confirmed: ${error.message}`
        );
      }

      throw error;
    }
  }
}
