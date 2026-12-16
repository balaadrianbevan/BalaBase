
/*
 * BALABASE FILE STORAGE SECURITY
 * Module: Project-Based File Storage Authorization
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { PERMISSIONS } from "./permissions.js";

/**
 * File storage security errors.
 */
export class FileStorageSecurityError extends Error {
  constructor(message, code = "FILE_STORAGE_ACCESS_DENIED", status = 403) {
    super(message);

    this.name = "FileStorageSecurityError";
    this.code = code;
    this.status = status;
  }
}

/**
 * BalaBase File Storage Security
 *
 * Uses the existing project authorization system
 * to control file uploads, downloads and deletion.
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
   * ownerId is always taken from the authorization result.
   */
  async requirePermission({
    userId,
    projectId,
    permission
  }) {
    userId = this.validateIdentifier(userId, "user ID");
    projectId = this.validateIdentifier(projectId, "project ID");

    try {
      const authorization =
        await this.projectAuthorization.requireAccess({
          userId,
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

    } catch (error) {
      if (error instanceof FileStorageSecurityError) {
        throw error;
      }

      throw error;
    }
  }

  /**
   * Authorize file uploads.
   */
  async authorizeUpload({
    userId,
    projectId
  }) {
    const authorization = await this.requirePermission({
      userId,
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
    userId,
    projectId,
    fileId
  }) {
    fileId = this.validateIdentifier(fileId, "file ID");

    const authorization = await this.requirePermission({
      userId,
      projectId,
      permission: PERMISSIONS.RECORD_READ
    });

    const file = this.fileStorage.getFile(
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
    userId,
    projectId,
    fileId
  }) {
    fileId = this.validateIdentifier(fileId, "file ID");

    const authorization = await this.requirePermission({
      userId,
      projectId,
      permission: PERMISSIONS.RECORD_DELETE
    });

    const file = this.fileStorage.getFile(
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
   * Check whether a user can access a file.
   */
  async checkFileAccess({
    userId,
    projectId,
    fileId
  }) {
    try {
      const result = await this.authorizeDownload({
        userId,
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
