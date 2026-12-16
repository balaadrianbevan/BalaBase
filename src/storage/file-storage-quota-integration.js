
/*
 * BALABASE FILE STORAGE QUOTA INTEGRATION
 * Module: Enforce Storage Quotas on Upload and Deletion
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class FileStorageQuotaIntegrationError extends Error {
  constructor(message, status = 503, code = "QUOTA_INTEGRATION_ERROR") {
    super(message);
    this.name = "FileStorageQuotaIntegrationError";
    this.status = status;
    this.code = code;
  }
}

function validateDependencies(fileStorage, quota) {
  if (
    !fileStorage ||
    typeof fileStorage.upload !== "function" ||
    typeof fileStorage.deleteFile !== "function" ||
    typeof fileStorage.getFile !== "function"
  ) {
    throw new TypeError("A valid file storage engine is required.");
  }

  if (
    !quota ||
    typeof quota.reserveUpload !== "function" ||
    typeof quota.commitUpload !== "function" ||
    typeof quota.cancelUpload !== "function" ||
    typeof quota.releaseStorage !== "function"
  ) {
    throw new TypeError("A valid file storage quota engine is required.");
  }
}

function mapQuotaError(error) {
  const code = String(error.code || "").toUpperCase();

  if (
    code.includes("QUOTA") ||
    code.includes("LIMIT") ||
    code.includes("FILE_COUNT")
  ) {
    return new FileStorageQuotaIntegrationError(
      error.message || "Project storage quota exceeded.",
      507,
      error.code || "STORAGE_QUOTA_EXCEEDED"
    );
  }

  return new FileStorageQuotaIntegrationError(
    "Storage quota protection is temporarily unavailable.",
    503,
    error.code || "QUOTA_SERVICE_UNAVAILABLE"
  );
}

export function createQuotaEnforcedFileStorage(options = {}) {
  const fileStorage = options.fileStorage;
  const quota = options.quota;

  validateDependencies(fileStorage, quota);

  return new Proxy(fileStorage, {
    get(target, property) {
      if (property === "upload") {
        return async function quotaProtectedUpload(input) {
          if (
            !input ||
            typeof input.ownerId !== "string" ||
            typeof input.projectId !== "string" ||
            !Buffer.isBuffer(input.data)
          ) {
            throw new TypeError("Invalid file upload request.");
          }

          let reservation;

          try {
            reservation = await quota.reserveUpload({
              ownerId: input.ownerId,
              projectId: input.projectId,
              size: input.data.length
            });
          } catch (error) {
            throw mapQuotaError(error);
          }

          const reservationId =
            reservation?.reservationId || reservation?.id;

          if (!reservationId) {
            throw new FileStorageQuotaIntegrationError(
              "Storage reservation could not be verified.",
              503,
              "INVALID_QUOTA_RESERVATION"
            );
          }

          let uploadedFile;

          try {
            uploadedFile = await target.upload(input);

            if (!uploadedFile || !uploadedFile.id) {
              throw new Error("File upload did not return a valid file.");
            }

            await quota.commitUpload(reservationId);

            return uploadedFile;
          } catch (error) {
            if (uploadedFile?.id) {
              try {
                await target.deleteFile(
                  input.ownerId,
                  input.projectId,
                  uploadedFile.id
                );
              } catch {
                throw new FileStorageQuotaIntegrationError(
                  "Upload finalization failed and cleanup requires attention.",
                  503,
                  "UPLOAD_ROLLBACK_FAILED"
                );
              }
            }

            try {
              await quota.cancelUpload(reservationId);
            } catch {
              // Preserve the original error.
            }

            if (
              error instanceof FileStorageQuotaIntegrationError
            ) {
              throw error;
            }

            throw new FileStorageQuotaIntegrationError(
              "File upload could not be completed.",
              503,
              "UPLOAD_FINALIZATION_FAILED"
            );
          }
        };
      }

      if (property === "deleteFile") {
        return async function quotaProtectedDelete(
          ownerId,
          projectId,
          fileId
        ) {
          const existingFile = target.getFile(
            ownerId,
            projectId,
            fileId
          );

          const result = await target.deleteFile(
            ownerId,
            projectId,
            fileId
          );

          if (!result?.success) {
            return result;
          }

          if (existingFile) {
            try {
              await quota.releaseStorage({
                ownerId,
                projectId,
                size: existingFile.size
              });
            } catch {
              throw new FileStorageQuotaIntegrationError(
                "File was deleted, but quota usage could not be updated.",
                503,
                "QUOTA_RELEASE_FAILED"
              );
            }
          }

          return result;
        };
      }

      const value = Reflect.get(target, property, target);

      return typeof value === "function"
        ? value.bind(target)
        : value;
    }
  });
}
