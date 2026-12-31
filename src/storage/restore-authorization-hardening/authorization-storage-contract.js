/*
 * BALABASE AUTHORIZATION STORAGE CONTRACT
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class AuthorizationStorageContract {
  static validate(options = {}) {
    const failures = [];

    if (
      !options.revocationStore ||
      typeof options.revocationStore.get !== "function" ||
      typeof options.revocationStore.put !== "function"
    ) {
      failures.push("revocationStore.get/put");
    }

    if (
      !options.replayStore ||
      typeof options.replayStore.putIfAbsent !== "function"
    ) {
      failures.push("replayStore.putIfAbsent");
    }

    if (
      !options.auditStore ||
      typeof options.auditStore.append !== "function"
    ) {
      failures.push("auditStore.append");
    }

    if (failures.length) {
      throw new TypeError(
        `Authorization storage contract failed: ${failures.join(", ")}`
      );
    }

    return Object.freeze({
      revocation: true,
      replay: true,
      audit: true
    });
  }
}
