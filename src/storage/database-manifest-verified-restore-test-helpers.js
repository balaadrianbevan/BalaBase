/*
 * BALABASE MANIFEST VERIFIED RESTORE TEST HELPERS
 * Version: 1.0.0
 */

import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

export function createVerifiedRestoreBackup(directory) {
  const backupPath = join(
    directory,
    "verified-backup.sqlite"
  );

  const database = new DatabaseSync(backupPath);

  try {
    database.exec(`
      CREATE TABLE database_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );

      CREATE TABLE database_records (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        data TEXT NOT NULL
      );

      INSERT INTO database_collections (
        id,
        name
      ) VALUES (
        'collection-1',
        'verified_collection'
      );

      INSERT INTO database_records (
        id,
        collection_id,
        data
      ) VALUES (
        'record-1',
        'collection-1',
        '{"name":"BalaBase backup test"}'
      );
    `);
  } finally {
    database.close();
  }

  return backupPath;
}
