
/*
 * BALABASE DATABASE BACKUP INTEGRITY VERIFIER
 * Version: 1.8.0
 *
 * Checks SQLite integrity, foreign keys,
 * required tables and SHA-256 file identity.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import {
  createHash
} from "node:crypto";
import {
  createReadStream,
  lstatSync
} from "node:fs";
import { resolve } from "node:path";

function validateFile(path) {
  if (
    typeof path !== "string" ||
    !path.trim()
  ) {
    throw new Error("Backup path is required.");
  }

  const absolutePath = resolve(path);
  const details = lstatSync(absolutePath);

  if (
    details.isSymbolicLink() ||
    !details.isFile()
  ) {
    throw new Error("Backup must be a regular file.");
  }

  if (details.size === 0) {
    throw new Error("Backup file is empty.");
  }

  return {
    path: absolutePath,
    sizeBytes: details.size
  };
}

async function calculateSHA256(path) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);

    stream.on("data", chunk => {
      hash.update(chunk);
    });

    stream.on("error", reject);

    stream.on("end", () => {
      resolveHash(hash.digest("hex"));
    });
  });
}

const DEFAULT_REQUIRED_TABLES = Object.freeze(["database_collections", "database_records"]);

export async function verifySQLiteBackup(path, options = {}) {
  const requiredTables = options.requiredTables ?? DEFAULT_REQUIRED_TABLES;
  if (!Array.isArray(requiredTables) ||
      requiredTables.some(name => typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) ||
      new Set(requiredTables).size !== requiredTables.length) {
    throw new TypeError("requiredTables must be a unique array of safe SQLite table names.");
  }
  const file = validateFile(path);

  let database;

  try {
    database = new DatabaseSync(file.path, {
      readOnly: true,
      timeout: 5000
    });

    const integrityRows = database.prepare(
      "PRAGMA integrity_check"
    ).all();

    const integrityMessages = integrityRows.map(
      row => String(Object.values(row)[0])
    );

    const integrityCheck =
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

    const tableNames = tableRows.map(
      row => row.name
    );

    const missingTables = requiredTables.filter(
      name => !tableNames.includes(name)
    );

    let committedWriteWatermark = null;
    let watermarkValid = true;
    if (tableNames.includes("balabase_recovery_watermark")) {
      const watermarkRow = database.prepare(`
        SELECT committed_sequence, last_transaction_id, committed_at
        FROM balabase_recovery_watermark
        WHERE singleton_id = 1
      `).get();
      const committedAtValid = watermarkRow?.committed_at == null ||
        Number.isFinite(Date.parse(watermarkRow.committed_at));
      watermarkValid = Boolean(watermarkRow &&
        Number.isSafeInteger(watermarkRow.committed_sequence) &&
        watermarkRow.committed_sequence >= 0 &&
        committedAtValid &&
        (watermarkRow.last_transaction_id == null || typeof watermarkRow.last_transaction_id === "string"));
      if (watermarkValid) {
        committedWriteWatermark = {
          sequence: watermarkRow.committed_sequence,
          lastTransactionId: watermarkRow.last_transaction_id ?? null,
          committedAt: watermarkRow.committed_at ?? null
        };
      }
    }

    const sha256 = await calculateSHA256(file.path);

    const valid =
      integrityCheck &&
      foreignKeyErrors.length === 0 &&
      missingTables.length === 0 &&
      watermarkValid;

    return {
      valid,
      path: file.path,
      sizeBytes: file.sizeBytes,
      sha256,
      integrityCheck,
      integrityMessages,
      foreignKeyErrors: foreignKeyErrors.length,
      requiredTablesPresent: missingTables.length === 0,
      missingTables,
      watermarkAvailable: committedWriteWatermark !== null,
      committedWriteWatermark,
      checkedAt: new Date().toISOString()
    };
  } finally {
    if (database) {
      database.close();
    }
  }
}
