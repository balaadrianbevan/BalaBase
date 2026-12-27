
/*
 * BALABASE DATABASE RESTORE VERIFIER
 * Version: 1.0.0
 *
 * Verifies restored SQLite databases using:
 * - Regular-file and symlink checks
 * - SHA-256 fingerprinting
 * - SQLite integrity checks
 * - Foreign-key checks
 * - Required-table checks
 * - Stable before-and-after fingerprints
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  createHash
} from "node:crypto";

import {
  lstatSync,
  readFileSync
} from "node:fs";

import { resolve } from "node:path";

import {
  DatabaseRestoreVerificationPolicy
} from "./database-restore-verification-policy.js";

import {
  DatabaseRestoreSQLiteInspector
} from "./database-restore-sqlite-inspector.js";

export class DatabaseRestoreVerifier {
  constructor(options = {}) {
    this.policy =
      options.policy ??
      new DatabaseRestoreVerificationPolicy();

    this.inspector =
      options.inspector ??
      new DatabaseRestoreSQLiteInspector();

    if (
      typeof this.inspector.inspect !== "function"
    ) {
      throw new TypeError(
        "inspector.inspect must be a function"
      );
    }
  }

  getFingerprint(databasePath) {
    const absolutePath = resolve(databasePath);
    const metadata = lstatSync(absolutePath);

    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw new Error(
        "Database must be a regular, non-symlink file"
      );
    }

    const content = readFileSync(absolutePath);

    return createHash("sha256")
      .update(content)
      .digest("hex");
  }

  verify(options = {}) {
    const {
      databasePath,
      expectedSHA256
    } = options;

    if (
      typeof databasePath !== "string" ||
      databasePath.trim() === ""
    ) {
      throw new TypeError("databasePath is required");
    }

    if (
      expectedSHA256 !== undefined &&
      (
        typeof expectedSHA256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(expectedSHA256)
      )
    ) {
      throw new TypeError("Invalid expectedSHA256");
    }

    const absolutePath = resolve(databasePath);

    const fingerprintBefore =
      this.getFingerprint(absolutePath);

    if (
      expectedSHA256 &&
      fingerprintBefore.toLowerCase() !==
        expectedSHA256.toLowerCase()
    ) {
      throw new Error(
        "Database fingerprint does not match expected SHA-256"
      );
    }

    const inspection =
      this.inspector.inspect(absolutePath);

    if (
      !inspection ||
      !Array.isArray(inspection.integrityCheck) ||
      !Array.isArray(inspection.foreignKeyViolations) ||
      !Array.isArray(inspection.tables)
    ) {
      throw new Error("Invalid SQLite inspection result");
    }

    const integrityPassed =
      inspection.integrityCheck.length > 0 &&
      inspection.integrityCheck.every(
        result => result === "ok"
      );

    if (
      this.policy.requireIntegrityCheck &&
      !integrityPassed
    ) {
      throw new Error(
        "SQLite integrity verification failed"
      );
    }

    if (
      this.policy.requireForeignKeyCheck &&
      inspection.foreignKeyViolations.length !== 0
    ) {
      throw new Error(
        "SQLite foreign-key verification failed"
      );
    }

    const missingTables =
      this.policy.requiredTables.filter(
        table => !inspection.tables.includes(table)
      );

    if (missingTables.length > 0) {
      throw new Error(
        `Required database tables are missing: ${missingTables.join(", ")}`
      );
    }

    const fingerprintAfter =
      this.getFingerprint(absolutePath);

    if (
      this.policy.requireStableFingerprint &&
      fingerprintBefore !== fingerprintAfter
    ) {
      throw new Error(
        "Database changed during restore verification"
      );
    }

    return {
      verified: true,
      databasePath: absolutePath,
      sha256: fingerprintAfter,
      evidenceReference: `sha256:${fingerprintAfter}`,
      integrityPassed,
      foreignKeyViolations: 0,
      requiredTablesPresent: true,
      missingTables: [],
      verifiedAt: new Date().toISOString()
    };
  }
}
