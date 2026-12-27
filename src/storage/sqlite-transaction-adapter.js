
/*
 * BALABASE SQLITE TRANSACTION ADAPTER
 * Version: 1.0.0
 *
 * Encapsulates SQLite-specific transaction commands.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class SQLiteTransactionAdapter {
  constructor(database) {
    if (
      !database ||
      typeof database.exec !== "function"
    ) {
      throw new Error(
        "A valid SQLite database connection is required."
      );
    }

    this.database = database;
  }

  begin() {
    this.database.exec("BEGIN IMMEDIATE;");
    return { success: true };
  }

  commit() {
    this.database.exec("COMMIT;");
    return { success: true };
  }

  rollback() {
    this.database.exec("ROLLBACK;");
    return { success: true };
  }

  isBusyError(error) {
    return (
      String(error?.code || "").includes("SQLITE_BUSY") ||
      String(error?.code || "").includes("SQLITE_LOCKED") ||
      /database is locked|database table is locked/i.test(
        String(error?.message || "")
      )
    );
  }

  checkConnection() {
    try {
      this.database.prepare("SELECT 1").get();
      return { connected: true };
    } catch {
      return { connected: false };
    }
  }
}
