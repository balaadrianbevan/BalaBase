
/*
 * BALABASE SQLITE DURABILITY INTEGRATION
 * Version: 1.0.0
 *
 * Applies and verifies durability settings on
 * an existing BalaBase SQLite adapter.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  configureSQLiteDurability
} from "./sqlite-durability-policy.js";

import {
  verifySQLiteDurability
} from "./sqlite-durability-verifier.js";

export function configureAdapterDurability(
  adapter,
  options = {}
) {
  if (
    !adapter ||
    !adapter.database ||
    !adapter.transactionManager
  ) {
    throw new Error(
      "A valid BalaBase SQLite adapter is required."
    );
  }

  if (adapter.closed === true) {
    throw new Error("Cannot configure a closed SQLite adapter.");
  }

  const stats = adapter.transactionManager.getStats();

  if (
    Number(stats.pendingOperations ?? 0) > 0 ||
    Number(stats.pending ?? 0) > 0
  ) {
    throw new Error(
      "Cannot change SQLite durability settings while operations are pending."
    );
  }

  const configuration = configureSQLiteDurability(
    adapter.database,
    options
  );

  const verification = verifySQLiteDurability(
    adapter.database,
    options
  );

  if (!verification.valid) {
    throw new Error(
      `SQLite durability verification failed: ${verification.failures.join(", ")}`
    );
  }

  return Object.freeze({
    configured: true,
    configuration,
    verification
  });
}
