
/*
 * BALABASE DATABASE STRESS TEST HELPERS
 * Version: 1.0.0
 *
 * Shared isolated SQLite setup for database
 * transaction and concurrency stress tests.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { SQLiteStorageAdapter } from "./sqlite-adapter.js";

export async function createDatabaseStressHarness() {
  const adapter = new SQLiteStorageAdapter({
    databasePath: ":memory:"
  });

  const userId = "stress-test-user";
  const projectId = "stress-test-project";

  try {
    const collection = await adapter.createCollection(
      userId,
      projectId,
      {
        name: "stress_records",
        description: "BalaBase database stress tests",
        fields: [
          {
            name: "name",
            type: "text"
          },
          {
            name: "sequence",
            type: "number"
          }
        ]
      }
    );

    return {
      adapter,
      manager: adapter.transactionManager,
      userId,
      projectId,
      collectionId: collection.id,

      async close() {
        adapter.close();
      }
    };
  } catch (error) {
    adapter.close();
    throw error;
  }
}
