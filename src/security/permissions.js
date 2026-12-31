
/*
 * BALABASE SECURITY AND PERMISSIONS ENGINE
 * Module: Permission Management
 * Version: 1.1.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * This module defines project-level access permissions.
 * Identities must come from a verified authentication system.
 *
 * DATABASE RESTORATION:
 * - Restricted to verified project owners.
 * - Editors and viewers cannot restore databases.
 */

export const PERMISSIONS = Object.freeze({
  PROJECT_READ: "project:read",
  PROJECT_UPDATE: "project:update",
  PROJECT_DELETE: "project:delete",

  COLLECTION_CREATE: "collection:create",
  COLLECTION_READ: "collection:read",
  COLLECTION_UPDATE: "collection:update",
  COLLECTION_DELETE: "collection:delete",

  RECORD_CREATE: "record:create",
  RECORD_READ: "record:read",
  RECORD_UPDATE: "record:update",
  RECORD_DELETE: "record:delete",
  RECORD_BATCH_WRITE: "record:batch-write",

  MEMBER_INVITE: "member:invite",
  MEMBER_REMOVE: "member:remove",
  MEMBER_MANAGE: "member:manage",

  DATABASE_RESTORE: "database:restore",
  API_KEY_MANAGE: "api-key:manage",
  REALTIME_SUBSCRIBE: "realtime:subscribe",
  REALTIME_PUBLISH: "realtime:publish",
  AI_USE: "ai:use",
  FUNCTION_INVOKE: "function:invoke",
  FUNCTION_READ: "function:read"
});

export const ROLES = Object.freeze({
  OWNER: "owner",
  EDITOR: "editor",
  VIEWER: "viewer"
});

const ROLE_PERMISSIONS = Object.freeze({
  [ROLES.OWNER]: Object.freeze(
    Object.values(PERMISSIONS)
  ),

  [ROLES.EDITOR]: Object.freeze([
    PERMISSIONS.PROJECT_READ,
    PERMISSIONS.COLLECTION_CREATE,
    PERMISSIONS.COLLECTION_READ,
    PERMISSIONS.COLLECTION_UPDATE,
    PERMISSIONS.RECORD_CREATE,
    PERMISSIONS.RECORD_READ,
    PERMISSIONS.RECORD_UPDATE,
    PERMISSIONS.RECORD_DELETE,
    PERMISSIONS.RECORD_BATCH_WRITE,
    PERMISSIONS.REALTIME_SUBSCRIBE,
    PERMISSIONS.REALTIME_PUBLISH,
    PERMISSIONS.AI_USE,
    PERMISSIONS.FUNCTION_INVOKE,
    PERMISSIONS.FUNCTION_READ
  ]),

  [ROLES.VIEWER]: Object.freeze([
    PERMISSIONS.PROJECT_READ,
    PERMISSIONS.COLLECTION_READ,
    PERMISSIONS.RECORD_READ,
    PERMISSIONS.REALTIME_SUBSCRIBE
  ])
});

export class PermissionError extends Error {
  constructor(message = "Permission denied.") {
    super(message);
    this.name = "PermissionError";
    this.code = "PERMISSION_DENIED";
  }
}

function validateIdentity(identity) {
  if (!identity || typeof identity !== "object") {
    throw new PermissionError(
      "A verified identity is required."
    );
  }

  if (
    typeof identity.uid !== "string" ||
    identity.uid.trim() === ""
  ) {
    throw new PermissionError(
      "Invalid user identity."
    );
  }

  if (identity.verified !== true) {
    throw new PermissionError(
      "Identity must be verified by the authentication system."
    );
  }
}

function validatePermission(permission) {
  if (!Object.values(PERMISSIONS).includes(permission)) {
    throw new TypeError(
      `Unknown permission: ${permission}`
    );
  }
}

export function getRolePermissions(role) {
  const permissions = ROLE_PERMISSIONS[role];

  if (!permissions) {
    throw new TypeError(
      `Unknown role: ${role}`
    );
  }

  return [...permissions];
}

export function hasPermission({
  identity,
  ownerId,
  role,
  permission
}) {
  validateIdentity(identity);
  validatePermission(permission);

  if (
    typeof ownerId !== "string" ||
    ownerId.trim() === ""
  ) {
    throw new TypeError(
      "A valid project owner ID is required."
    );
  }

  // Verified project owner receives all project permissions.
  if (identity.uid === ownerId) {
    return true;
  }

  // Other users must have an explicitly permitted role.
  const allowedPermissions = ROLE_PERMISSIONS[role];

  if (!allowedPermissions) {
    return false;
  }

  return allowedPermissions.includes(permission);
}

export function requirePermission(options) {
  const allowed = hasPermission(options);

  if (!allowed) {
    throw new PermissionError(
      `Access denied: ${options.permission}`
    );
  }

  return true;
}

export function listAvailableRoles() {
  return Object.values(ROLES);
}

export function listAvailablePermissions() {
  return Object.values(PERMISSIONS);
}
