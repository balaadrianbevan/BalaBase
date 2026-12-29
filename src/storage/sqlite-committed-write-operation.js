/*
 * BALABASE SQLITE COMMITTED-WRITE OPERATION
 * Version: 1.0.0
 *
 * Commits an application mutation and its recovery watermark
 * as one indivisible SQLite transaction.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export function runSQLiteCommittedWrite(database, watermark, operation, options = {}) {
  if (!database || typeof database.exec !== "function" ||
      typeof database.isTransaction !== "boolean") {
    throw new TypeError("A valid SQLite database is required.");
  }
  if (!watermark || typeof watermark.recordCommittedWrite !== "function") {
    throw new TypeError("A committed-write watermark is required.");
  }
  if (typeof operation !== "function") {
    throw new TypeError("A write operation is required.");
  }
  if (database.isTransaction) {
    throw new Error("Nested committed-write transactions are not supported.");
  }

  const transactionId = options.transactionId ?? randomUUID();
  if (typeof transactionId !== "string" || !transactionId.trim() ||
      transactionId.length > 128) {
    throw new TypeError("A valid transaction ID is required.");
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    const outcome = operation();
    const wrapped = outcome !== null && typeof outcome === "object" &&
      Object.prototype.hasOwnProperty.call(outcome, "changed");
    const changed = wrapped ? outcome.changed : true;
    if (typeof changed !== "boolean") {
      throw new TypeError("The write operation changed result must be boolean.");
    }
    if (changed) watermark.recordCommittedWrite({ transactionId });
    database.exec("COMMIT");
    return wrapped && Object.prototype.hasOwnProperty.call(outcome, "value")
      ? outcome.value
      : outcome;
  } catch (error) {
    if (database.isTransaction) {
      try {
        database.exec("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          "The committed write failed and rollback also failed."
        );
      }
    }
    throw error;
  }
}
