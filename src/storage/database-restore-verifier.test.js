
/*
 * BALABASE DATABASE RESTORE VERIFIER TESTS
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

import {
  DatabaseRestoreVerifier
} from "./database-restore-verifier.js";

function createFixture() {
  const directory = mkdtempSync(
    join(tmpdir(), "balabase-restore-verifier-")
  );

  const databasePath = join(directory, "database.sqlite");

  writeFileSync(databasePath, "test-database-content");

  return {
    directory,
    databasePath
  };
}

function createInspector(overrides = {}) {
  return {
    inspect() {
      return {
        integrityCheck: ["ok"],
        foreignKeyViolations: [],
        tables: [
          "database_collections",
          "database_records"
        ],
        ...overrides
      };
    }
  };
}

function runTest(name, callback) {
  try {
    callback();
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${name}\n`);
    throw error;
  }
}

const fixture = createFixture();

try {
  runTest("verifies a valid database", () => {
    const verifier = new DatabaseRestoreVerifier({
      inspector: createInspector()
    });

    const result = verifier.verify({
      databasePath: fixture.databasePath
    });

    assert.equal(result.verified, true);
    assert.equal(result.integrityPassed, true);
    assert.equal(result.foreignKeyViolations, 0);
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
  });

  runTest("rejects an incorrect expected fingerprint", () => {
    const verifier = new DatabaseRestoreVerifier({
      inspector: createInspector()
    });

    assert.throws(
      () => verifier.verify({
        databasePath: fixture.databasePath,
        expectedSHA256: "0".repeat(64)
      }),
      /fingerprint/
    );
  });

  runTest("rejects an invalid integrity result", () => {
    const verifier = new DatabaseRestoreVerifier({
      inspector: createInspector({
        integrityCheck: ["database malformed"]
      })
    });

    assert.throws(
      () => verifier.verify({
        databasePath: fixture.databasePath
      }),
      /integrity/
    );
  });

  runTest("rejects foreign-key violations", () => {
    const verifier = new DatabaseRestoreVerifier({
      inspector: createInspector({
        foreignKeyViolations: [
          { table: "records", rowid: 1 }
        ]
      })
    });

    assert.throws(
      () => verifier.verify({
        databasePath: fixture.databasePath
      }),
      /foreign-key/
    );
  });

  runTest("rejects missing required tables", () => {
    const verifier = new DatabaseRestoreVerifier({
      inspector: createInspector({
        tables: ["database_collections"]
      })
    });

    assert.throws(
      () => verifier.verify({
        databasePath: fixture.databasePath
      }),
      /missing/
    );
  });

  runTest("rejects invalid inspection output", () => {
    const verifier = new DatabaseRestoreVerifier({
      inspector: {
        inspect() {
          return {};
        }
      }
    });

    assert.throws(
      () => verifier.verify({
        databasePath: fixture.databasePath
      }),
      /inspection/
    );
  });

  runTest("accepts the correct expected fingerprint", () => {
    const expectedSHA256 = createHash("sha256")
      .update("test-database-content")
      .digest("hex");

    const verifier = new DatabaseRestoreVerifier({
      inspector: createInspector()
    });

    const result = verifier.verify({
      databasePath: fixture.databasePath,
      expectedSHA256
    });

    assert.equal(result.verified, true);
  });

  process.stdout.write(
    "\nDatabase restore verifier tests passed: 7\n"
  );
} finally {
  rmSync(fixture.directory, {
    recursive: true,
    force: true
  });
}
