/*
 * BALABASE RESTORE PERMISSION POLICY
 * Version: 1.0.0
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestorePermissionPolicy {
  constructor(options = {}) {
    this.permission = options.permission ?? "database:restore";
    this.action = options.action ?? "database.restore";

    if (
      typeof this.permission !== "string" ||
      !this.permission.trim()
    ) {
      throw new TypeError("Permission is required");
    }

    if (
      typeof this.action !== "string" ||
      !this.action.trim()
    ) {
      throw new TypeError("Action is required");
    }
  }

  async authorize(options = {}) {
    const {
      securityContext,
      projectAuthorization,
      projectId
    } = options;

    if (
      !securityContext ||
      securityContext.trusted !== true
    ) {
      return Object.freeze({
        authorized: false,
        reason: "UNTRUSTED_CONTEXT"
      });
    }

    if (
      typeof projectId !== "string" ||
      !projectId.trim() ||
      securityContext.projectId !== projectId
    ) {
      return Object.freeze({
        authorized: false,
        reason: "PROJECT_SCOPE_MISMATCH"
      });
    }

    if (
      !projectAuthorization ||
      typeof projectAuthorization.authorize !== "function"
    ) {
      throw new TypeError(
        "Project authorization provider is required"
      );
    }

    const result = await projectAuthorization.authorize({
      securityContext,
      projectId,
      permission: this.permission
    });

    if (
      !result ||
      result.authorized !== true ||
      result.projectId !== projectId ||
      result.userId !== securityContext.userId
    ) {
      return Object.freeze({
        authorized: false,
        reason: "PERMISSION_DENIED"
      });
    }

    return Object.freeze({
      authorized: true,
      principalId: securityContext.userId,
      projectId,
      permission: this.permission,
      action: this.action
    });
  }
}
