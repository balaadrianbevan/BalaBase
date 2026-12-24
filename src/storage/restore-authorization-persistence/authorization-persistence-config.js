/*
 * BALABASE AUTHORIZATION PERSISTENCE CONFIG
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationPersistenceConfig {
  static create(options = {}) {
    const busyTimeoutMs = options.busyTimeoutMs ?? 5000;

    if (
      !Number.isSafeInteger(busyTimeoutMs) ||
      busyTimeoutMs < 0 ||
      busyTimeoutMs > 60000
    ) {
      throw new TypeError("Invalid authorization busy timeout");
    }

    return Object.freeze({
      busyTimeoutMs,
      verifyAuditOnStartup: options.verifyAuditOnStartup !== false,
      requirePersistentStorage: true,
      allowMemoryDatabase: options.allowMemoryDatabase === true
    });
  }
}
