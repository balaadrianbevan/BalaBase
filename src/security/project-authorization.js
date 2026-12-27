
/*
 * BALABASE PROJECT AUTHORIZATION SERVICE
 * Module: Trusted Project Ownership and Access Control
 * Version: 1.1.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Purpose:
 * Verify project ownership and membership using
 * an authentic BalaBase security context.
 *
 * SECURITY:
 * - Deny by default.
 * - Never trust caller-supplied user IDs.
 * - Never trust caller-supplied roles.
 * - Identity must come from a genuine security context.
 */

import {
  hasPermission,
  PERMISSIONS
} from "./permissions.js";

import {
  getTrustedUserId
} from "./security-context.js";

/**
 * Project authorization errors.
 */
export class ProjectAuthorizationError extends Error {
  constructor(
    message = "Project access denied.",
    code = "PROJECT_ACCESS_DENIED"
  ) {
    super(message);

    this.name = "ProjectAuthorizationError";
    this.code = code;
  }
}

const VALID_ROLES = Object.freeze([
  "owner",
  "editor",
  "viewer"
]);

const VALID_PERMISSIONS = Object.freeze(
  Object.values(PERMISSIONS)
);

export class BalaBaseProjectAuthorization {
  constructor(projectStore) {
    if (
      !projectStore ||
      typeof projectStore.getProject !== "function" ||
      typeof projectStore.getMember !== "function"
    ) {
      throw new ProjectAuthorizationError(
        "A valid project store is required.",
        "INVALID_PROJECT_STORE"
      );
    }

    this.projectStore = projectStore;
  }

  /**
   * Validate an identity obtained from the trusted
   * security-context verification system.
   */
  validateUserId(userId) {
    if (
      typeof userId !== "string" ||
      userId.trim() === "" ||
      userId.length > 128
    ) {
      throw new ProjectAuthorizationError(
        "A valid authenticated user ID is required.",
        "INVALID_USER_ID"
      );
    }

    return userId.trim();
  }

  validateProjectId(projectId) {
    if (
      typeof projectId !== "string" ||
      projectId.trim() === "" ||
      projectId.length > 128
    ) {
      throw new ProjectAuthorizationError(
        "A valid project ID is required.",
        "INVALID_PROJECT_ID"
      );
    }

    return projectId.trim();
  }

  validatePermission(permission) {
    if (!VALID_PERMISSIONS.includes(permission)) {
      throw new ProjectAuthorizationError(
        "Unknown project permission.",
        "INVALID_PERMISSION"
      );
    }

    return permission;
  }

  /**
   * Authorize a project operation.
   *
   * IMPORTANT:
   * A plain userId is never accepted as proof
   * of identity.
   *
   * Identity is derived exclusively from a genuine
   * BalaBase security context.
   */
  async authorize({
    securityContext,
    projectId,
    permission
  } = {}) {
    let trustedUserId;

    try {
      trustedUserId = getTrustedUserId(
        securityContext
      );
    } catch {
      throw new ProjectAuthorizationError(
        "Unable to verify authenticated identity.",
        "IDENTITY_VERIFICATION_FAILED"
      );
    }

    if (!trustedUserId) {
      throw new ProjectAuthorizationError(
        "A valid trusted security context is required.",
        "INVALID_SECURITY_CONTEXT"
      );
    }

    const authenticatedUserId =
      this.validateUserId(trustedUserId);

    const cleanProjectId =
      this.validateProjectId(projectId);

    const requiredPermission =
      this.validatePermission(permission);

    let project;

    try {
      project = await this.projectStore.getProject(
        cleanProjectId
      );
    } catch {
      throw new ProjectAuthorizationError(
        "Unable to verify project access.",
        "PROJECT_LOOKUP_FAILED"
      );
    }

    if (
      !project ||
      typeof project.owner_user_id !== "string" ||
      project.owner_user_id.trim() === ""
    ) {
      throw new ProjectAuthorizationError(
        "Project not found or access denied.",
        "PROJECT_NOT_FOUND"
      );
    }

    let membership = null;
    let role = null;

    /*
     * Project ownership is determined only
     * by the trusted project record.
     */
    if (
      project.owner_user_id === authenticatedUserId
    ) {
      role = "owner";

      membership = {
        project_id: cleanProjectId,
        user_id: authenticatedUserId,
        role: "owner"
      };
    } else {
      try {
        membership = await this.projectStore.getMember(
          cleanProjectId,
          authenticatedUserId
        );
      } catch {
        throw new ProjectAuthorizationError(
          "Unable to verify project membership.",
          "MEMBERSHIP_LOOKUP_FAILED"
        );
      }

      if (!membership) {
        throw new ProjectAuthorizationError(
          "Project not found or access denied.",
          "PROJECT_ACCESS_DENIED"
        );
      }

      /*
       * Membership roles must come from the
       * trusted project store, never request data.
       */
      role = membership.role;

      if (
        !VALID_ROLES.includes(role) ||
        role === "owner"
      ) {
        throw new ProjectAuthorizationError(
          "Invalid project membership.",
          "INVALID_MEMBERSHIP"
        );
      }

      if (
        membership.user_id !== authenticatedUserId ||
        membership.project_id !== cleanProjectId
      ) {
        throw new ProjectAuthorizationError(
          "Project membership verification failed.",
          "INVALID_MEMBERSHIP"
        );
      }
    }

    /*
     * This identity is constructed only after
     * successful trusted-context verification.
     */
    const verifiedIdentity = {
      uid: authenticatedUserId,
      verified: true
    };

    let allowed;

    try {
      allowed = hasPermission({
        identity: verifiedIdentity,
        ownerId: project.owner_user_id,
        role,
        permission: requiredPermission
      });
    } catch {
      throw new ProjectAuthorizationError(
        "Permission verification failed.",
        "PERMISSION_CHECK_FAILED"
      );
    }

    if (!allowed) {
      throw new ProjectAuthorizationError(
        "You do not have permission to perform this action.",
        "PERMISSION_DENIED"
      );
    }

    return {
      authorized: true,
      userId: authenticatedUserId,
      projectId: cleanProjectId,
      ownerId: project.owner_user_id,
      role,
      permission: requiredPermission,
      project
    };
  }

  /**
   * Require authorization or throw an error.
   */
  async requireAccess(options) {
    const result = await this.authorize(options);

    if (!result.authorized) {
      throw new ProjectAuthorizationError();
    }

    return result;
  }
}
