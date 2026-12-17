
/*
 * BALABASE DATABASE CRASH TEST FIXTURE
 * Version: 1.9.0
 *
 * Test-only child process.
 * Starts a transaction and terminates before committing.
 *
 * Exit code 23 is intentional.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const [databasePath, collectionId] =
  process.argv.slice(2);

if (
  !databasePath ||
  !collectionId
) {
  console.error("Database path and collection ID are required.");
  process.exit(2);
}

const database = new DatabaseSync(databasePath);

database.exec(`
  PRAGMA foreign_keys = ON;
  BEGIN IMMEDIATE;
`);

const now = new Date().toISOString();

database.prepare(`
  INSERT INTO database_records (
    id,
    collection_id,
    user_id,
    project_id,
    data_json,
    created_at,
    updated_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?)
`).run(
  randomUUID(),
  collectionId,
  "crash-test-user",
  "crash-test-project",
  JSON.stringify({
    name: "Uncommitted crash test record"
  }),
  now,
  now
);

/*
 * Intentionally terminate without COMMIT or ROLLBACK.
 * SQLite should roll back the unfinished transaction
 * when the operating system releases the connection.
 */

process.exit(23);
