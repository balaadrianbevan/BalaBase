
/*
 * BALABASE DATABASE RECOVERY ASSESSMENT
 * Version: 1.9.0
 *
 * Read-only SQLite recovery and integrity assessment.
 * This service never repairs or modifies database contents.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  lstatSync
} from "node:fs";
import { resolve } from "node:path";

const REQUIRED_TABLES = [
  "database_collections",
  "database_records"
];

function validateDatabasePath(path) {
  if (
    typeof path !== "string" ||
    !path.trim()
  ) {
    throw new Error("A database path is required.");
  }

  const absolutePath = resolve(path);

  if (!existsSync(absolutePath)) {
    throw new Error("Database file does not exist.");
  }

  const details = lstatSync(absolutePath);

  if (
    details.isSymbolicLink() ||
    !details.isFile()
  ) {
    throw new Error(
      "Database path must reference a regular file."
    );
  }

  if (details.size === 0) {
    throw new Error("Database file is empty.");
  }

  return absolutePath;
}

function getMessages(rows) {
  return rows.map(row =>
    String(Object.values(row)[0])
  );
}

export class DatabaseRecoveryAssessment {
  async assessDatabase(databasePath) {
    const path = validateDatabasePath(databasePath);
    let database;

    try {
      database = new DatabaseSync(path, {
        readOnly: true,
        timeout: 5000
      });

      const quickCheckRows = database.prepare(
        "PRAGMA quick_check"
      ).all();

      const quickCheckMessages = getMessages(
        quickCheckRows
      );

      const quickCheckPassed =
        quickCheckMessages.length === 1 &&
        quickCheckMessages[0] === "ok";

      const integrityRows = database.prepare(
        "PRAGMA integrity_check"
      ).all();

      const integrityMessages = getMessages(
        integrityRows
      );

      const integrityPassed =
        integrityMessages.length === 1 &&
        integrityMessages[0] === "ok";

      const foreignKeyErrors = database.prepare(
        "PRAGMA foreign_key_check"
      ).all();

      const tableRows = database.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
      `).all();

      const availableTables = tableRows.map(
        row => row.name
      );

      const missingTables = REQUIRED_TABLES.filter(
        table => !availableTables.includes(table)
      );

      const journalModeRow = database.prepare(
        "PRAGMA journal_mode"
      ).get();

      const journalMode = String(
        Object.values(journalModeRow)[0]
      ).toLowerCase();

      const healthy =
        quickCheckPassed &&
        integrityPassed &&
        foreignKeyErrors.length === 0 &&
        missingTables.length === 0;

      return {
        success: true,
        healthy,
        recoveryRequired: !healthy,
        databasePath: path,
        quickCheck: {
          passed: quickCheckPassed,
          messages: quickCheckMessages
        },
        integrityCheck: {
          passed: integrityPassed,
          messages: integrityMessages
        },
        foreignKeyCheck: {
          passed: foreignKeyErrors.length === 0,
          errorCount: foreignKeyErrors.length,
          errors: foreignKeyErrors
        },
        schemaCheck: {
          passed: missingTables.length === 0,
          requiredTables: REQUIRED_TABLES,
          availableTables,
          missingTables
        },
        journalMode,
        automaticRepairPerformed: false,
        dataModified: false,
        assessedAt: new Date().toISOString()
      };
    } catch (error) {
      throw new Error(
        `Database recovery assessment failed: ${error.message}`
      );
    } finally {
      if (database) {
        database.close();
      }
    }
  }
}
