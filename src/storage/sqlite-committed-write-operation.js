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
  if (!database || typeof database.exec !== "function") {
    throw new TypeError("A valid SQLite database is required.");
  }
  if (!watermark || typeof watermark.recordCommittedWrite !== "function") {
    throw new TypeError("A committed-write watermark is required.");
  }
  if (typeof operation !== "function") {
    throw new TypeError("A write operation is required.");
  }
  const transactionId = options.transactionId ?? randomUUID();
  if (typeof transactionId !== "string" || !transactionId.trim() ||
      transactionId.length > 128) {
    throw new TypeError("A valid transaction ID is required.");
  }

  database.exec("BEGIN IMMEDIATE");
  let transactionOpen = true;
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
    transactionOpen = false;
    return wrapped && Object.prototype.hasOwnProperty.call(outcome, "value")
      ? outcome.value
      : outcome;
  } catch (error) {
    if (transactionOpen) {
      try {
        database.exec("ROLLBACK");
        transactionOpen = false;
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
