
/*
 * BALABASE FILE STORAGE QUOTA INTEGRATION
 * Module: Enforce Storage Quotas on Upload and Deletion
 * Version: 1.1.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Responsibilities:
 * - Reserve quota before file uploads.
 * - Commit quota after successful uploads.
 * - Roll back uploaded files if quota commitment fails.
 * - Cancel reservations after failed uploads.
 * - Release quota only after successful deletion.
 * - Fail closed when quota protection is unavailable.
 */

export class FileStorageQuotaIntegrationError extends Error {
  constructor(
    message,
    status = 503,
    code = "QUOTA_INTEGRATION_ERROR"
  ) {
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
    throw new TypeError(
      "A valid file storage engine is required."
    );
  }

  if (
    !quota ||
    typeof quota.reserveUpload !== "function" ||
    typeof quota.commitUpload !== "function" ||
    typeof quota.cancelUpload !== "function" ||
    typeof quota.releaseStorage !== "function"
  ) {
    throw new TypeError(
      "A valid file storage quota engine is required."
    );
  }
}

function validateUploadInput(input) {
  if (
    !input ||
    typeof input.ownerId !== "string" ||
    !input.ownerId.trim() ||
    typeof input.projectId !== "string" ||
    !input.projectId.trim() ||
    !Buffer.isBuffer(input.data) ||
    input.data.length < 1
  ) {
    throw new FileStorageQuotaIntegrationError(
      "Invalid file upload request.",
      400,
      "INVALID_FILE_UPLOAD"
    );
  }
}

function mapQuotaError(error) {
  const code = String(
    error?.code || ""
  ).toUpperCase();

  if (
    code.includes("QUOTA") ||
    code.includes("LIMIT") ||
    code.includes("FILE_COUNT")
  ) {
    return new FileStorageQuotaIntegrationError(
      error.message ||
        "Storage quota exceeded.",
      507,
      error.code || "STORAGE_QUOTA_EXCEEDED"
    );
  }

  return new FileStorageQuotaIntegrationError(
    "Storage quota protection is temporarily unavailable.",
    503,
    error?.code || "QUOTA_SERVICE_UNAVAILABLE"
  );
}

async function cancelReservation(quota, reservationId) {
  try {
    const result = await quota.cancelUpload(
      reservationId
    );

    if (result?.success !== true) {
      throw new Error(
        "Reservation cancellation was not confirmed."
      );
    }
  } catch {
    throw new FileStorageQuotaIntegrationError(
      "Upload reservation cleanup failed. Quota reconciliation may be required.",
      503,
      "RESERVATION_CLEANUP_FAILED"
    );
  }
}

async function rollbackUploadedFile(
  fileStorage,
  ownerId,
  projectId,
  fileId
) {
  try {
    const result = await fileStorage.deleteFile(
      ownerId,
      projectId,
      fileId
    );

    if (result?.success !== true) {
      throw new Error(
        "Uploaded file cleanup was not confirmed."
      );
    }
  } catch {
    throw new FileStorageQuotaIntegrationError(
      "Upload rollback failed. Storage reconciliation requires attention.",
      503,
      "UPLOAD_ROLLBACK_FAILED"
    );
  }
}

export function createQuotaEnforcedFileStorage(options = {}) {
  const fileStorage = options.fileStorage;
  const quota = options.quota;

  validateDependencies(fileStorage, quota);

  return new Proxy(fileStorage, {
    get(target, property) {

      // QUOTA-PROTECTED UPLOAD

      if (property === "upload") {
        return async function quotaProtectedUpload(input) {
          validateUploadInput(input);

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
            reservation?.reservationId ||
            reservation?.id;

          if (
            reservation?.success !== true ||
            typeof reservationId !== "string" ||
            !reservationId.trim()
          ) {
            throw new FileStorageQuotaIntegrationError(
              "Storage reservation could not be verified.",
              503,
              "INVALID_QUOTA_RESERVATION"
            );
          }

          let uploadedFile;

          try {
            // Store the actual file.
            uploadedFile = await target.upload(input);

            if (
              !uploadedFile ||
              typeof uploadedFile.id !== "string" ||
              !uploadedFile.id.trim()
            ) {
              throw new FileStorageQuotaIntegrationError(
                "File storage did not return valid file metadata.",
                503,
                "INVALID_UPLOADED_FILE"
              );
            }

            if (
              uploadedFile.size !== undefined &&
              uploadedFile.size !== input.data.length
            ) {
              throw new FileStorageQuotaIntegrationError(
                "Stored file size does not match the upload.",
                503,
                "FILE_SIZE_MISMATCH"
              );
            }

            // Commit quota only after successful storage.
            const committed = await quota.commitUpload(
              reservationId
            );

            if (committed?.success !== true) {
              throw new Error(
                "Quota commitment was not confirmed."
              );
            }

            return uploadedFile;

          } catch (error) {

            // If the file exists, remove it before
            // releasing its reservation.
            if (uploadedFile?.id) {
              await rollbackUploadedFile(
                target,
                input.ownerId,
                input.projectId,
                uploadedFile.id
              );
            }

            await cancelReservation(
              quota,
              reservationId
            );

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

      // QUOTA-PROTECTED DELETION

      if (property === "deleteFile") {
        return async function quotaProtectedDelete(
          ownerId,
          projectId,
          fileId
        ) {
          let existingFile;

          try {
            existingFile = await target.getFile(
              ownerId,
              projectId,
              fileId
            );
          } catch {
            throw new FileStorageQuotaIntegrationError(
              "File metadata could not be verified.",
              503,
              "FILE_METADATA_UNAVAILABLE"
            );
          }

          const result = await target.deleteFile(
            ownerId,
            projectId,
            fileId
          );

          if (!result?.success) {
            return result;
          }

          // Release usage only after actual deletion.
          if (existingFile) {
            if (
              !Number.isSafeInteger(existingFile.size) ||
              existingFile.size < 1
            ) {
              throw new FileStorageQuotaIntegrationError(
                "Deleted file metadata is invalid. Quota reconciliation is required.",
                503,
                "INVALID_DELETED_FILE_SIZE"
              );
            }

            try {
              const released = await quota.releaseStorage({
                ownerId,
                projectId,
                size: existingFile.size
              });

              if (released?.success !== true) {
                throw new Error(
                  "Quota release was not confirmed."
                );
              }

            } catch {
              throw new FileStorageQuotaIntegrationError(
                "File was deleted, but quota usage could not be updated. Reconciliation is required.",
                503,
                "QUOTA_RELEASE_FAILED"
              );
            }
          }

          return result;
        };
      }

      // PRESERVE OTHER STORAGE METHODS

      const value = Reflect.get(
        target,
        property,
        target
      );

      return typeof value === "function"
        ? value.bind(target)
        : value;
    }
  });
}
