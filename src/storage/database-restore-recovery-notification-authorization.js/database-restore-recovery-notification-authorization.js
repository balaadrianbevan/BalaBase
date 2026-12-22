
/*
 * BALABASE NOTIFICATION RECOVERY AUTHORIZATION
 * Version: 1.0.0
 *
 * Validates explicit operator authorization through
 * an injected permission provider.
 *
 * Does not grant permissions or authenticate operators.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryNotificationAuthorization {
  constructor(options = {}) {
    const { permissionProvider } = options;

    if (
      !permissionProvider ||
      typeof permissionProvider.hasPermission !== "function"
    ) {
      throw new TypeError(
        "A permissionProvider with hasPermission() is required"
      );
    }

    this.permissionProvider = permissionProvider;
  }

  authorize(request = {}) {
    const {
      action,
      operatorReference,
      confirmed
    } = request;

    if (action !== "notification.recover") {
      return false;
    }

    if (confirmed !== true) {
      return false;
    }

    if (
      typeof operatorReference !== "string" ||
      operatorReference.trim().length === 0
    ) {
      return false;
    }

    return this.permissionProvider.hasPermission({
      permission: "notification.recover",
      operatorReference: operatorReference.trim()
    }) === true;
  }
}
