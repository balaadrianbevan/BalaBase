
/*
 * BALABASE DATABASE RESTORE RECOVERY POLICY
 * Version: 1.0.0
 *
 * Validates and freezes restore recovery settings.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryPolicy {
  constructor(options = {}) {
    if (
      !options ||
      typeof options !== "object" ||
      Array.isArray(options)
    ) {
      throw new Error("Recovery policy options must be an object.");
    }

    const {
      enabled = true,
      requireOfflineConfirmation = true,
      allowOverwrite = false,
      requireExpectedSHA256 = false,
      maximumAttempts = 3
    } = options;

    for (const [name, value] of Object.entries({
      enabled,
      requireOfflineConfirmation,
      allowOverwrite,
      requireExpectedSHA256
    })) {
      if (typeof value !== "boolean") {
        throw new Error(`${name} must be a boolean.`);
      }
    }

    if (
      !Number.isSafeInteger(maximumAttempts) ||
      maximumAttempts < 1 ||
      maximumAttempts > 100
    ) {
      throw new Error(
        "maximumAttempts must be an integer between 1 and 100."
      );
    }

    this.enabled = enabled;
    this.requireOfflineConfirmation =
      requireOfflineConfirmation;
    this.allowOverwrite = allowOverwrite;
    this.requireExpectedSHA256 = requireExpectedSHA256;
    this.maximumAttempts = maximumAttempts;

    Object.freeze(this);
  }

  validateRestore(options = {}) {
    if (!this.enabled) {
      throw new Error("Database restore recovery is disabled.");
    }

    if (
      this.requireOfflineConfirmation &&
      options.confirmOfflineRestore !== true
    ) {
      throw new Error(
        "Explicit offline restore confirmation is required."
      );
    }

    if (
      options.overwrite === true &&
      !this.allowOverwrite
    ) {
      throw new Error(
        "Restore overwrite is prohibited by recovery policy."
      );
    }

    if (
      this.requireExpectedSHA256 &&
      (
        typeof options.expectedSHA256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(options.expectedSHA256)
      )
    ) {
      throw new Error(
        "A valid expected SHA-256 fingerprint is required."
      );
    }

    return true;
  }

  toJSON() {
    return {
      enabled: this.enabled,
      requireOfflineConfirmation:
        this.requireOfflineConfirmation,
      allowOverwrite: this.allowOverwrite,
      requireExpectedSHA256:
        this.requireExpectedSHA256,
      maximumAttempts: this.maximumAttempts
    };
  }
}
