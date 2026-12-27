/*
 * BALABASE RESOURCE SCOPE VALIDATOR
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17ResourceScopeValidator {
  validate(options = {}) {
    const {
      principalId,
      projectId,
      resourceId,
      action
    } = options;

    for (const [name, value] of Object.entries({
      principalId,
      projectId,
      resourceId,
      action
    })) {
      if (
        typeof value !== "string" ||
        !value.trim()
      ) {
        throw new TypeError(`${name} is required`);
      }
    }

    if (action !== "database.restore") {
      throw new Error("Unsupported authorization action");
    }

    if (
      resourceId.length > 2048 ||
      projectId.length > 256 ||
      principalId.length > 256
    ) {
      throw new Error("Authorization scope exceeds limits");
    }

    return Object.freeze({
      principalId: principalId.trim(),
      projectId: projectId.trim(),
      resourceId: resourceId.trim(),
      action
    });
  }
}
