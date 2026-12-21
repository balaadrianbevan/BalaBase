
/*
 * BALABASE DATABASE RESTORE SQLITE INSPECTOR
 * Version: 1.0.0
 *
 * Performs read-only SQLite integrity, foreign-key,
 * and schema inspection.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import {
  lstatSync
} from "node:fs";
import { resolve } from "node:path";

export class DatabaseRestoreSQLiteInspector {
  inspect(databasePath) {
    if (
      typeof databasePath !== "string" ||
      databasePath.trim() === ""
    ) {
      throw new TypeError("databasePath is required");
    }

    const absolutePath = resolve(databasePath);
    const metadata = lstatSync(absolutePath);

    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw new Error(
        "Database must be a regular, non-symlink file"
      );
    }

    let database;

    try {
      database = new DatabaseSync(absolutePath, {
        readOnly: true
      });

      const integrityRows = database
        .prepare("PRAGMA integrity_check")
        .all();

      const integrityCheck = integrityRows.map(row =>
        String(row.integrity_check ?? "")
      );

      const foreignKeyViolations = database
        .prepare("PRAGMA foreign_key_check")
        .all();

      const tableRows = database.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
        ORDER BY name
      `).all();

      const tables = tableRows.map(row =>
        String(row.name)
      );

      return {
        databasePath: absolutePath,
        integrityCheck,
        foreignKeyViolations,
        tables
      };
    } finally {
      if (database) {
        database.close();
      }
    }
  }
}
