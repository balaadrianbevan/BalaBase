
/*
 * BALABASE SQLITE DURABILITY VERIFIER
 * Version: 1.0.0
 *
 * Independently checks active SQLite PRAGMA settings.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const SYNCHRONOUS_NAMES = Object.freeze({
  0: "OFF",
  1: "NORMAL",
  2: "FULL",
  3: "EXTRA"
});

export function verifySQLiteDurability(
  database,
  expected = {}
) {
  if (
    !database ||
    typeof database.prepare !== "function"
  ) {
    throw new Error("A valid SQLite database connection is required.");
  }

  const journalMode = String(
    database.prepare("PRAGMA journal_mode").get()?.journal_mode ?? ""
  ).toUpperCase();

  const synchronous = Number(
    database.prepare("PRAGMA synchronous").get()?.synchronous
  );

  const busyTimeout = Number(
    database.prepare("PRAGMA busy_timeout").get()?.timeout
  );

  const foreignKeys = Number(
    database.prepare("PRAGMA foreign_keys").get()?.foreign_keys
  ) === 1;

  const actual = {
    journalMode,
    synchronous,
    synchronousName: SYNCHRONOUS_NAMES[synchronous] ?? "UNKNOWN",
    busyTimeout,
    foreignKeys
  };

  const failures = [];

  const expectedJournalMode =
    expected.journalMode ?? "DELETE";

  const expectedSynchronous =
    expected.synchronous ?? "FULL";

  const expectedBusyTimeout =
    expected.busyTimeout ?? 5000;

  const expectedForeignKeys =
    expected.foreignKeys ?? true;

  const journalMatches =
    journalMode === expectedJournalMode ||
    (expectedJournalMode === "DELETE" && journalMode === "MEMORY");

  if (!journalMatches) {
    failures.push("journal_mode");
  }

  if (synchronous !== ({
    OFF: 0,
    NORMAL: 1,
    FULL: 2,
    EXTRA: 3
  })[expectedSynchronous]) {
    failures.push("synchronous");
  }

  if (busyTimeout !== expectedBusyTimeout) {
    failures.push("busy_timeout");
  }

  if (foreignKeys !== expectedForeignKeys) {
    failures.push("foreign_keys");
  }

  return Object.freeze({
    valid: failures.length === 0,
    actual: Object.freeze(actual),
    failures: Object.freeze(failures),
    checkedAt: new Date().toISOString()
  });
}
