/*
 * BALABASE DATABASE BACKUP MANIFEST
 * Version: 1.9.3
 *
 * Provides durable backup metadata,
 * asynchronous SQLite integrity verification,
 * and backup hash validation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
  verifySQLiteBackup
} from "./database-backup-integrity.js";

const MANIFEST_VERSION = 1;

function validDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime());
}

function readJson(path) {
  let parsed;

  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(
      `Unable to read backup manifest: ${error.message}`
    );
  }

  if (
    !parsed ||
    parsed.version !== MANIFEST_VERSION ||
    !Array.isArray(parsed.backups)
  ) {
    throw new Error(
      "Backup manifest has an unsupported or invalid format."
    );
  }

  return parsed;
}

function readRecoveryWatermark(backupPath) {
  const database = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const table = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get("balabase_recovery_watermark");
    if (!table) return null;
    const row = database.prepare(
      "SELECT committed_sequence, last_transaction_id, committed_at FROM balabase_recovery_watermark WHERE singleton_id = 1"
    ).get();
    if (!row || !Number.isSafeInteger(row.committed_sequence) || row.committed_sequence < 0 ||
        (row.last_transaction_id !== null && typeof row.last_transaction_id !== "string") ||
        (row.committed_at !== null && !validDate(row.committed_at)) ||
        (row.committed_sequence === 0 && (row.last_transaction_id !== null || row.committed_at !== null)) ||
        (row.committed_sequence > 0 && (!row.last_transaction_id || !validDate(row.committed_at)))) {
      throw new Error("Backup contains an invalid committed-write recovery watermark.");
    }
    const historyStateTable = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get("balabase_recovery_write_history_state");
    if (!historyStateTable) {
      return Object.freeze({
        version: 1,
        sequence: row.committed_sequence,
        lastTransactionId: row.last_transaction_id ?? null,
        committedAt: row.committed_at ?? null,
        historyVersion: 0,
        historyCompleteFromSequence: null
      });
    }
    const historyState = database.prepare(`
      SELECT complete_from_sequence, history_version
      FROM balabase_recovery_write_history_state
      WHERE singleton_id = 1
    `).get();
    const historyEventsTable = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
    ).get("balabase_recovery_write_events");
    if (!historyState || !historyEventsTable ||
        !Number.isSafeInteger(historyState.complete_from_sequence) ||
        historyState.complete_from_sequence < 0 ||
        historyState.complete_from_sequence > row.committed_sequence ||
        historyState.history_version !== 1) {
      throw new Error("Backup contains invalid committed-write event history metadata.");
    }
    const expectedEventCount =
      row.committed_sequence - historyState.complete_from_sequence;
    const eventCoverage = database.prepare(`
      SELECT COUNT(*) AS event_count,
             MIN(committed_sequence) AS first_sequence,
             MAX(committed_sequence) AS last_sequence
      FROM balabase_recovery_write_events
      WHERE committed_sequence > ?
        AND committed_sequence <= ?
    `).get(
      historyState.complete_from_sequence,
      row.committed_sequence
    );
    if (Number(eventCoverage.event_count) !== expectedEventCount ||
        (expectedEventCount > 0 &&
          (Number(eventCoverage.first_sequence) !== historyState.complete_from_sequence + 1 ||
           Number(eventCoverage.last_sequence) !== row.committed_sequence))) {
      throw new Error("Backup contains incomplete committed-write event history.");
    }
    return Object.freeze({
      version: 1,
      sequence: row.committed_sequence,
      lastTransactionId: row.last_transaction_id ?? null,
      committedAt: row.committed_at ?? null,
      historyVersion: historyState.history_version,
      historyCompleteFromSequence: historyState.complete_from_sequence
    });
  } finally { database.close(); }
}
function writeJsonAtomically(path, value) {
  const directory = dirname(path);

  mkdirSync(directory, { recursive: true });

  const temporaryPath =
    `${path}.${randomUUID()}.tmp`;

  let descriptor;

  try {
    descriptor = openSync(
      temporaryPath,
      "wx",
      0o600
    );

    writeFileSync(
      descriptor,
      `${JSON.stringify(value, null, 2)}\n`,
      "utf8"
    );

    fsyncSync(descriptor);
    closeSync(descriptor);

    descriptor = undefined;

    renameSync(temporaryPath, path);
  } catch (error) {
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {}
    }

    try {
      unlinkSync(temporaryPath);
    } catch {}

    throw new Error(
      `Unable to write backup manifest: ${error.message}`
    );
  }
}

export class DatabaseBackupManifest {
  constructor(options = {}) {
    if (
      typeof options.manifestPath !== "string" ||
      options.manifestPath.trim() === ""
    ) {
      throw new TypeError(
        "manifestPath must be a non-empty string."
      );
    }

    this.manifestPath = resolve(options.manifestPath);
  }

  readManifest() {
    if (!existsSync(this.manifestPath)) {
      return {
        version: MANIFEST_VERSION,
        backups: []
      };
    }

    return readJson(this.manifestPath);
  }

  listBackups() {
    const manifest = this.readManifest();

    return [...manifest.backups].sort(
      (a, b) =>
        new Date(b.createdAt) - new Date(a.createdAt)
    );
  }

  async recordBackup(options = {}) {
    if (
      typeof options.backupPath !== "string" ||
      options.backupPath.trim() === ""
    ) {
      throw new TypeError(
        "backupPath must be a non-empty string."
      );
    }

    const backupPath = resolve(options.backupPath);

    const createdAt =
      options.createdAt ?? new Date().toISOString();

    if (!validDate(createdAt)) {
      throw new TypeError(
        "createdAt must be a valid date."
      );
    }

    let fileInfo;

    try {
      fileInfo = lstatSync(backupPath);
    } catch {
      throw new Error("Backup file does not exist.");
    }

    if (
      fileInfo.isSymbolicLink() ||
      !fileInfo.isFile()
    ) {
      throw new Error(
        "Backup path must be a regular, non-symbolic-link file."
      );
    }

    // IMPORTANT: Wait for real SQLite verification.
    const verification =
      await verifySQLiteBackup(backupPath, {
        requiredTables: options.requiredTables
      });

    if (!verification.valid) {
      throw new Error(
        "Backup integrity verification failed."
      );
    }

    const manifest = this.readManifest();

    if (
      manifest.backups.some(
        entry => entry.backupPath === backupPath
      )
    ) {
      throw new Error(
        "This backup is already recorded in the manifest."
      );
    }

    const recoveryWatermark = readRecoveryWatermark(backupPath);

    const entry = {
      id: randomUUID(),
      backupPath,
      createdAt: new Date(createdAt).toISOString(),
      recordedAt: new Date().toISOString(),
      sizeBytes: verification.sizeBytes,
      sha256: verification.sha256,
      integrityCheck: verification.integrityCheck,
      requiredTables: options.requiredTables ?? [
        "database_collections",
        "database_records"
      ],
      sourcePath:
        typeof options.sourcePath === "string"
          ? resolve(options.sourcePath)
          : null,
      ...(recoveryWatermark ? { recoveryWatermark } : {})
    };

    manifest.backups.push(entry);

    writeJsonAtomically(
      this.manifestPath,
      manifest
    );

    return { ...entry };
  }

  removeBackups(ids) {
    if (
      !Array.isArray(ids) ||
      ids.some(id => typeof id !== "string")
    ) {
      throw new TypeError(
        "ids must be an array of string IDs."
      );
    }

    const idSet = new Set(ids);
    const manifest = this.readManifest();

    const before = manifest.backups.length;

    manifest.backups = manifest.backups.filter(
      entry => !idSet.has(entry.id)
    );

    const removedCount =
      before - manifest.backups.length;

    if (removedCount > 0) {
      writeJsonAtomically(
        this.manifestPath,
        manifest
      );
    }

    return { removedCount };
  }

  async verifyEntry(id) {
    if (
      typeof id !== "string" ||
      id.trim() === ""
    ) {
      throw new TypeError(
        "A backup ID is required."
      );
    }

    const entry = this.readManifest().backups.find(
      backup => backup.id === id
    );

    if (!entry) {
      throw new Error(
        "Backup entry was not found."
      );
    }

    // IMPORTANT: Wait for real SQLite verification.
    const verification =
      await verifySQLiteBackup(entry.backupPath, {
        requiredTables: entry.requiredTables
      });

    return {
      id: entry.id,
      backupPath: entry.backupPath,
      recordedSHA256: entry.sha256,
      ...verification,
      hashMatches:
        verification.sha256 === entry.sha256
    };
  }
}
