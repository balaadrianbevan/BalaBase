/*
 * BALABASE MANIFEST VERIFIED RESTORE CONTRACT
 * Version: 1.0.0
 *
 * Validates manifest-bound restoration requests.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export function validateManifestVerifiedRestoreOptions(
  options = {}
) {
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options)
  ) {
    throw new TypeError(
      "Restore options must be an object."
    );
  }

  const {
    backupId,
    destinationPath,
    confirmOfflineRestore,
    overwrite = false
  } = options;

  if (
    typeof backupId !== "string" ||
    backupId.trim() === ""
  ) {
    throw new TypeError(
      "A valid manifest backup ID is required."
    );
  }

  if (
    typeof destinationPath !== "string" ||
    destinationPath.trim() === ""
  ) {
    throw new TypeError(
      "A restore destination path is required."
    );
  }

  if (confirmOfflineRestore !== true) {
    throw new Error(
      "Offline restoration confirmation is required."
    );
  }

  if (typeof overwrite !== "boolean") {
    throw new TypeError(
      "Overwrite must be a boolean."
    );
  }

  return {
    backupId: backupId.trim(),
    destinationPath: destinationPath.trim(),
    confirmOfflineRestore: true,
    overwrite
  };
}
