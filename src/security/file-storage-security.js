
/*
 * BALABASE FILE STORAGE SECURITY
 * Module: Trusted Project-Based File Storage Authorization
 * Version: 1.1.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { PERMISSIONS } from "./permissions.js";

/**
 * File storage security errors.
 */
export class FileStorageSecurityError extends Error {
  constructor(
    message,
    code = "FILE_STORAGE_ACCESS_DENIED",
    status = 403
  ) {
    super(message);

    this.name = "FileStorageSecurityError";
    this.code = code;
    this.status = status;
  }
}

/**
 * BalaBase File Storage Security.
 *
 * All file operations require a trusted security context.
 * The project authorization service verifies that context
 * and determines the actual project owner and permissions.
 *
 * Caller-supplied user IDs are never used as proof of identity.
 */
export class BalaBaseFileStorageSecurity {
  constructor({
    projectAuthorization,
    fileStorage
  } = {}) {
    if (
      !projectAuthorization ||
      typeof projectAuthorization.requireAccess !== "function"
    ) {
      throw new Error(
        "A valid project authorization service is required."
      );
    }

    if (
      !fileStorage ||
      typeof fileStorage.getFile !== "function"
    ) {
      throw new Error(
        "A valid file storage service is required."
      );
    }

    this.projectAuthorization = projectAuthorization;
    this.fileStorage = fileStorage;
  }

  /**
   * Validate required identifiers.
   */
  validateIdentifier(value, label) {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 128
    ) {
      throw new FileStorageSecurityError(
        `Invalid ${label}.`,
        "INVALID_IDENTIFIER",
        400
      );
    }

    return value.trim();
  }

  /**
   * Obtain trusted project authorization.
   *
   * The project authorization service must verify
   * the supplied security context.
   *
   * ownerId is taken only from its authorization result.
   */
  async requirePermission({
    securityContext,
    projectId,
    permission
  } = {}) {
    if (
      !securityContext ||
      typeof securityContext !== "object" ||
      Array.isArray(securityContext)
    ) {
      throw new FileStorageSecurityError(
        "A trusted security context is required.",
        "INVALID_SECURITY_CONTEXT",
        401
      );
    }

    projectId = this.validateIdentifier(
      projectId,
      "project ID"
    );

    const authorization =
      await this.projectAuthorization.requireAccess({
        securityContext,
        projectId,
        permission
      });

    if (
      !authorization ||
      authorization.authorized !== true ||
      typeof authorization.ownerId !== "string" ||
      !authorization.ownerId.trim()
    ) {
      throw new FileStorageSecurityError(
        "Project authorization was not granted.",
        "FILE_STORAGE_ACCESS_DENIED",
        403
      );
    }

    return authorization;
  }

  /**
   * Authorize file uploads.
   */
  async authorizeUpload({
    securityContext,
    projectId
  } = {}) {
    const authorization = await this.requirePermission({
      securityContext,
      projectId,
      permission: PERMISSIONS.RECORD_CREATE
    });

    return {
      authorized: true,
      operation: "upload",
      userId: authorization.userId,
      projectId: authorization.projectId,
      ownerId: authorization.ownerId,
      role: authorization.role,
      permission: PERMISSIONS.RECORD_CREATE
    };
  }

  /**
   * Authorize file downloads.
   */
  async authorizeDownload({
    securityContext,
    projectId,
    fileId
  } = {}) {
    fileId = this.validateIdentifier(
      fileId,
      "file ID"
    );

    const authorization = await this.requirePermission({
      securityContext,
      projectId,
      permission: PERMISSIONS.RECORD_READ
    });

    const file = await this.fileStorage.getFile(
      authorization.ownerId,
      authorization.projectId,
      fileId
    );

    if (!file) {
      throw new FileStorageSecurityError(
        "File not found.",
        "FILE_NOT_FOUND",
        404
      );
    }

    return {
      authorized: true,
      operation: "download",
      userId: authorization.userId,
      projectId: authorization.projectId,
      ownerId: authorization.ownerId,
      role: authorization.role,
      permission: PERMISSIONS.RECORD_READ,
      file
    };
  }

  /**
   * Authorize file deletion.
   */
  async authorizeDelete({
    securityContext,
    projectId,
    fileId
  } = {}) {
    fileId = this.validateIdentifier(
      fileId,
      "file ID"
    );

    const authorization = await this.requirePermission({
      securityContext,
      projectId,
      permission: PERMISSIONS.RECORD_DELETE
    });

    const file = await this.fileStorage.getFile(
      authorization.ownerId,
      authorization.projectId,
      fileId
    );

    if (!file) {
      throw new FileStorageSecurityError(
        "File not found.",
        "FILE_NOT_FOUND",
        404
      );
    }

    return {
      authorized: true,
      operation: "delete",
      userId: authorization.userId,
      projectId: authorization.projectId,
      ownerId: authorization.ownerId,
      role: authorization.role,
      permission: PERMISSIONS.RECORD_DELETE,
      file
    };
  }

  /**
   * Check whether a file can be accessed.
   */
  async checkFileAccess({
    securityContext,
    projectId,
    fileId
  } = {}) {
    try {
      const result = await this.authorizeDownload({
        securityContext,
        projectId,
        fileId
      });

      return {
        allowed: true,
        file: result.file,
        role: result.role
      };

    } catch (error) {
      return {
        allowed: false,
        code: error.code || "FILE_STORAGE_ACCESS_DENIED",
        message: error.message,
        status: error.status || 403
      };
    }
  }
}
