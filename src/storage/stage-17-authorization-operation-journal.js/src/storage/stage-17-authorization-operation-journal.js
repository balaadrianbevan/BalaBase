/*
 * BALABASE AUTHORIZATION OPERATION JOURNAL
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 *
 * Append-only JSONL journal.
 * Rejects malformed records rather than silently repairing history.
 */

import {
  mkdir,
  open,
  readFile
} from "node:fs/promises";

import {
  dirname,
  resolve
} from "node:path";

const STATES = new Set([
  "started",
  "succeeded",
  "failed",
  "reconciled"
]);

export class Stage17AuthorizationOperationJournal {
  constructor(options = {}) {
    if (
      typeof options.filePath !== "string" ||
      !options.filePath.trim()
    ) {
      throw new TypeError("Journal filePath is required");
    }

    this.filePath = resolve(options.filePath);
    this.queue = Promise.resolve();
  }

  append(record = {}) {
    const operation = this.queue.then(
      () => this.appendOne(record)
    );

    this.queue = operation.catch(() => {});
    return operation;
  }

  async appendOne(record) {
    const normalized = this.validateRecord(record);

    await mkdir(dirname(this.filePath), {
      recursive: true
    });

    const handle = await open(this.filePath, "a", 0o600);

    try {
      await handle.writeFile(
        `${JSON.stringify(normalized)}\n`,
        "utf8"
      );

      await handle.sync();
    } finally {
      await handle.close();
    }

    return normalized;
  }

  async list() {
    await this.queue;

    let content;

    try {
      content = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }

    if (content.length === 0) return [];

    if (!content.endsWith("\n")) {
      throw new Error("Journal has an incomplete final record");
    }

    const lines = content.trimEnd().split("\n");
    const records = [];

    for (const line of lines) {
      let parsed;

      try {
        parsed = JSON.parse(line);
      } catch {
        throw new Error("Journal contains invalid JSON");
      }

      records.push(this.validateRecord(parsed));
    }

    return records;
  }

  async getIncompleteOperations() {
    const records = await this.list();
    const operations = new Map();

    for (const record of records) {
      const current = operations.get(record.operationId);

      if (record.state === "started") {
        if (current) {
          throw new Error("Operation has multiple start records");
        }

        operations.set(record.operationId, record);
        continue;
      }

      if (!current) {
        throw new Error("Operation transition has no start record");
      }

      if (
        current.destinationPath !== record.destinationPath ||
        current.authorizationId !== record.authorizationId
      ) {
        throw new Error("Operation identity changed in journal");
      }

      if (
        record.state === "succeeded" ||
        record.state === "failed" ||
        record.state === "reconciled"
      ) {
        operations.delete(record.operationId);
      }
    }

    return [...operations.values()];
  }

  validateRecord(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new TypeError("Journal record must be an object");
    }

    for (const key of [
      "operationId",
      "authorizationId",
      "destinationPath",
      "state"
    ]) {
      if (
        typeof record[key] !== "string" ||
        !record[key].trim()
      ) {
        throw new TypeError(`${key} is required`);
      }
    }

    if (!STATES.has(record.state)) {
      throw new Error("Invalid journal state");
    }

    if (
      record.timestamp !== undefined &&
      !Number.isSafeInteger(record.timestamp)
    ) {
      throw new TypeError("Invalid journal timestamp");
    }

    return Object.freeze({
      operationId: record.operationId.trim(),
      authorizationId: record.authorizationId.trim(),
      destinationPath: record.destinationPath.trim(),
      state: record.state,
      timestamp: record.timestamp ?? Date.now(),
      evidenceReference: record.evidenceReference ?? null,
      errorCode: record.errorCode ?? null
    });
  }
}
