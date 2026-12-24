/*
 * BALABASE AUTHORIZATION SCHEMA INITIALIZER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import {
  AUTHORIZATION_SCHEMA,
  AUTHORIZATION_SCHEMA_VERSION
} from "./authorization-schema.js";
import { AuthorizationDatabaseValidator } from "./authorization-database-validator.js";
import { AuthorizationSQLiteTransaction } from "./authorization-sqlite-transaction.js";

export class AuthorizationSchemaInitializer {
  static initialize(database) {
    AuthorizationDatabaseValidator.assertOpen(database);

    const transaction = new AuthorizationSQLiteTransaction(database);

    transaction.run(db => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS balabase_authorization_schema_version (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          version INTEGER NOT NULL
        )
      `);

      const existing = db.prepare(`
        SELECT version
        FROM balabase_authorization_schema_version
        WHERE id = 1
      `).get();

      if (
        existing &&
        Number(existing.version) > AUTHORIZATION_SCHEMA_VERSION
      ) {
        throw new Error("Authorization schema is newer than this runtime");
      }

      for (const statement of AUTHORIZATION_SCHEMA) {
        db.exec(statement);
      }

      db.prepare(`
        INSERT INTO balabase_authorization_schema_version (id, version)
        VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET version = excluded.version
      `).run(AUTHORIZATION_SCHEMA_VERSION);
    });

    return Object.freeze({
      initialized: true,
      version: AUTHORIZATION_SCHEMA_VERSION
    });
  }
}
