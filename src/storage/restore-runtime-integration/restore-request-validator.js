/*
 * BALABASE RESTORE REQUEST VALIDATOR
 * Version: 1.1.0
 * Accepts legacy local restore requests and the paired remote snapshot contract.
 * FOR THE GLORY OF YAHUAH
 */

const LOCAL_FIELDS = new Set([
  "backupPath",
  "destinationPath",
  "expectedSha256",
  "offlineConfirmed"
]);
const REMOTE_FIELDS = new Set([
  "snapshotId",
  "databaseBackupKey",
  "databaseBackupSha256"
]);
const SNAPSHOT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DATABASE_KEY = /^database\\/[a-z][a-z0-9-]{0,63}\\/[A-Za-z0-9._-]+\\.sqlite$/;
const SHA256 = /^[a-f0-9]{64}$/i;

export class RestoreRequestValidator {
  validate(input = {}) {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      throw new TypeError("Invalid restore request");
    }

    const keys = Object.keys(input);
    const remote = keys.some(key => REMOTE_FIELDS.has(key));
    const allowed = remote ? REMOTE_FIELDS : LOCAL_FIELDS;
    for (const key of keys) {
      if (!allowed.has(key)) {
        throw new Error("Unsupported restore request field: " + key);
      }
    }

    if (remote) {
      if (keys.length !== REMOTE_FIELDS.size ||
          !SNAPSHOT_ID.test(input.snapshotId ?? "") ||
          !DATABASE_KEY.test(input.databaseBackupKey ?? "") ||
          !SHA256.test(input.databaseBackupSha256 ?? "")) {
        throw new TypeError("Invalid paired remote restore request");
      }
      return Object.freeze({
        snapshotId: input.snapshotId,
        databaseBackupKey: input.databaseBackupKey,
        databaseBackupSha256: input.databaseBackupSha256.toLowerCase()
      });
    }

    for (const field of ["backupPath", "destinationPath"]) {
      if (typeof input[field] !== "string" || input[field].trim() === "") {
        throw new TypeError(field + " is required");
      }
    }
    if (input.expectedSha256 !== undefined &&
        (typeof input.expectedSha256 !== "string" || !SHA256.test(input.expectedSha256))) {
      throw new TypeError("Invalid expected SHA-256 value");
    }
    if (input.offlineConfirmed !== undefined && typeof input.offlineConfirmed !== "boolean") {
      throw new TypeError("offlineConfirmed must be boolean");
    }
    return Object.freeze({
      backupPath: input.backupPath,
      destinationPath: input.destinationPath,
      ...(input.expectedSha256 ? { expectedSha256: input.expectedSha256.toLowerCase() } : {}),
      ...(input.offlineConfirmed !== undefined ? { offlineConfirmed: input.offlineConfirmed } : {})
    });
  }
}
