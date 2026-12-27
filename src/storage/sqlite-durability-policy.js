
/*
 * BALABASE SQLITE DURABILITY POLICY
 * Version: 1.0.0
 *
 * Applies explicit SQLite durability settings
 * and verifies the settings accepted by SQLite.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const SYNCHRONOUS_VALUES = Object.freeze({
  OFF: 0,
  NORMAL: 1,
  FULL: 2,
  EXTRA: 3
});

function readPragma(database, name) {
  return database.prepare(`PRAGMA ${name}`).get();
}

function validateOptions(options) {
  const journalMode = options.journalMode ?? "DELETE";
  const synchronous = options.synchronous ?? "FULL";
  const busyTimeout = options.busyTimeout ?? 5000;
  const foreignKeys = options.foreignKeys ?? true;

  if (journalMode !== "DELETE") {
    throw new Error(
      "Only DELETE journal mode is supported by this durability policy."
    );
  }

  if (!Object.hasOwn(SYNCHRONOUS_VALUES, synchronous)) {
    throw new Error("Unsupported SQLite synchronous setting.");
  }

  if (
    !Number.isInteger(busyTimeout) ||
    busyTimeout < 0 ||
    busyTimeout > 120000
  ) {
    throw new Error("Invalid SQLite busy timeout.");
  }

  if (typeof foreignKeys !== "boolean") {
    throw new Error("foreignKeys must be a boolean.");
  }

  return {
    journalMode,
    synchronous,
    busyTimeout,
    foreignKeys
  };
}

export function configureSQLiteDurability(
  database,
  options = {}
) {
  if (
    !database ||
    typeof database.exec !== "function" ||
    typeof database.prepare !== "function"
  ) {
    throw new Error("A valid SQLite database connection is required.");
  }

  const requested = validateOptions(options);

  const journalResult = database
    .prepare(`PRAGMA journal_mode = ${requested.journalMode}`)
    .get();

  const actualJournalMode = String(
    journalResult?.journal_mode ?? ""
  ).toUpperCase();

  // SQLite in-memory databases use MEMORY journal mode.
  const isMemoryDatabase = actualJournalMode === "MEMORY";

  if (
    actualJournalMode !== requested.journalMode &&
    !(isMemoryDatabase && requested.journalMode === "DELETE")
  ) {
    throw new Error(
      `SQLite journal mode mismatch: requested ${requested.journalMode}, received ${actualJournalMode}.`
    );
  }

  database.exec(
    `PRAGMA synchronous = ${SYNCHRONOUS_VALUES[requested.synchronous]}`
  );

  database.exec(
    `PRAGMA busy_timeout = ${requested.busyTimeout}`
  );

  database.exec(
    `PRAGMA foreign_keys = ${requested.foreignKeys ? "ON" : "OFF"}`
  );

  const actualSynchronous = Number(
    readPragma(database, "synchronous")?.synchronous
  );

  const actualBusyTimeout = Number(
    readPragma(database, "busy_timeout")?.timeout
  );

  const actualForeignKeys = Number(
    readPragma(database, "foreign_keys")?.foreign_keys
  );

  const expectedSynchronous =
    SYNCHRONOUS_VALUES[requested.synchronous];

  if (actualSynchronous !== expectedSynchronous) {
    throw new Error("SQLite synchronous configuration was not applied.");
  }

  if (actualBusyTimeout !== requested.busyTimeout) {
    throw new Error("SQLite busy timeout configuration was not applied.");
  }

  if (actualForeignKeys !== Number(requested.foreignKeys)) {
    throw new Error("SQLite foreign-key configuration was not applied.");
  }

  return Object.freeze({
    requested: Object.freeze({ ...requested }),
    actual: Object.freeze({
      journalMode: actualJournalMode,
      synchronous: actualSynchronous,
      busyTimeout: actualBusyTimeout,
      foreignKeys: actualForeignKeys === 1
    }),
    memoryDatabase: isMemoryDatabase,
    verified: true
  });
}
