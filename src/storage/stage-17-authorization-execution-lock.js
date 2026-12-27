/*
 * BALABASE AUTHORIZATION EXECUTION LOCK
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 *
 * Process-local coordination only.
 * Use a persistent shared lock for multi-process deployments.
 */

export class Stage17AuthorizationExecutionLock {
  constructor() {
    this.locks = new Map();
  }

  acquire(resourceId, operationId) {
    this.validate(resourceId, "resourceId");
    this.validate(operationId, "operationId");

    if (this.locks.has(resourceId)) {
      return Object.freeze({
        acquired: false,
        reason: "RESOURCE_ALREADY_LOCKED"
      });
    }

    const token = Object.freeze({
      resourceId,
      operationId,
      nonce: Symbol("authorization-lock")
    });

    this.locks.set(resourceId, token);

    let released = false;

    return Object.freeze({
      acquired: true,
      release: () => {
        if (released) return false;

        const current = this.locks.get(resourceId);

        if (current !== token) {
          return false;
        }

        released = true;
        this.locks.delete(resourceId);
        return true;
      }
    });
  }

  isLocked(resourceId) {
    this.validate(resourceId, "resourceId");
    return this.locks.has(resourceId);
  }

  validate(value, name) {
    if (
      typeof value !== "string" ||
      !value.trim()
    ) {
      throw new TypeError(`${name} is required`);
    }
  }
}
