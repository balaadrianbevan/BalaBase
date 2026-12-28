/*
 * BALABASE TIGRIS REMOTE RESTORE REQUEST VALIDATOR
 * Version: 1.0.0
 * Accepts remote snapshot identifiers only; never filesystem paths.
 * FOR THE GLORY OF YAHUAH
 */

const ALLOWED_FIELDS = new Set([
  "snapshotId",
  "databaseBackupKey",
  "databaseBackupSha256"
]);

const SNAPSHOT_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const DATABASE_KEY =
  /^database\/file-metadata\/[A-Za-z0-9._-]+\.sqlite$/;

const SHA256 = /^[a-f0-9]{64}$/i;

export class TigrisRemoteRestoreRequestValidator {
  validate(input = {}) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input)
    ) {
      throw new TypeError("A remote restore request object is required.");
    }

    for (const key of Object.keys(input)) {
      if (!ALLOWED_FIELDS.has(key)) {
        throw new Error(
          `Unsupported remote restore request field: ${key}`
        );
      }
    }

    if (
      typeof input.snapshotId !== "string" ||
      !SNAPSHOT_ID.test(input.snapshotId)
    ) {
      throw new TypeError("A valid remote file snapshot ID is required.");
    }

    if (
      typeof input.databaseBackupKey !== "string" ||
      !DATABASE_KEY.test(input.databaseBackupKey)
    ) {
      throw new TypeError("A valid file-metadata backup object key is required.");
    }

    if (
      typeof input.databaseBackupSha256 !== "string" ||
      !SHA256.test(input.databaseBackupSha256)
    ) {
      throw new TypeError("A valid database backup SHA-256 is required.");
    }

    return Object.freeze({
      snapshotId: input.snapshotId.toLowerCase(),
      databaseBackupKey: input.databaseBackupKey,
      databaseBackupSha256: input.databaseBackupSha256.toLowerCase()
    });
  }
}
