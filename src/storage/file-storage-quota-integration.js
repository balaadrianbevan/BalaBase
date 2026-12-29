
/*
 * BALABASE FILE STORAGE QUOTA INTEGRATION
 * Module: Enforce Storage Quotas on Upload and Deletion
 * Version: 1.1.2
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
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
  const code = String(error?.code || "").toUpperCase();

  if (
    code.includes("QUOTA") ||
    code.includes("LIMIT") ||
    code.includes("FILE_COUNT")
  ) {
    return new FileStorageQuotaIntegrationError(
      error.message || "Storage quota exceeded.",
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
    const result = await quota.cancelUpload(reservationId);

    if (result?.success !== true) {
      throw new Error("Reservation cancellation failed.");
    }
  } catch {
    throw new FileStorageQuotaIntegrationError(
      "Reservation cleanup failed. Reconciliation is required.",
      503,
      "RESERVATION_CLEANUP_FAILED"
    );
  }
}

async function rollbackUploadedFile(
  fileStorage,
  ownerId,
  projectId,
  fileId,
  reservationId
) {
  try {
    const result = await fileStorage.deleteFile(
      ownerId,
      projectId,
      fileId,
      { reservationId, releaseQuota: false }
    );

    if (result?.success !== true) {
      throw new Error("File rollback failed.");
    }
  } catch {
    throw new FileStorageQuotaIntegrationError(
      "Upload rollback failed. Reconciliation is required.",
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

          if (reservation?.success === false) {
            throw mapQuotaError(reservation);
          }

          const reservationId =
            reservation?.reservationId ||
            reservation?.id;

          if (
            typeof reservationId !== "string" ||
            !reservationId.trim()
          ) {
            throw new FileStorageQuotaIntegrationError(
              "Storage reservation could not be verified.",
              503,
              "INVALID_QUOTA_RESERVATION"
            );
          }

          const atomicSqlite =
            target.database && quota.database === target.database &&
            typeof quota.deleteFileAndQueueCleanup === "function" &&
            typeof quota.queueOrphanCleanup === "function";
          const atomicPostgres =
            target.metadataStore &&
            typeof target.metadataStore.schemaName === "string" &&
            target.metadataStore.schemaName === quota.schemaName &&
            typeof quota.commitUpload === "function";

          let uploadedFile;

          try {
            if (atomicPostgres) await target.metadataStore.ensureSchema();
            uploadedFile = await target.upload(
              atomicSqlite || atomicPostgres
                ? { ...input, deferMetadataCommit: true }
                : input
            );

            if (
              !uploadedFile ||
              typeof uploadedFile.id !== "string" ||
              !uploadedFile.id.trim()
            ) {
              throw new Error(
                "File storage returned invalid metadata."
              );
            }

            if (
              uploadedFile.size !== undefined &&
              uploadedFile.size !== input.data.length
            ) {
              throw new Error(
                "Stored file size mismatch."
              );
            }

            const committed = await quota.commitUpload(
              reservationId,
              atomicSqlite || atomicPostgres
                ? { fileMetadata: uploadedFile }
                : undefined
            );

            if (committed?.success !== true) {
              throw new Error(
                "Quota commitment failed."
              );
            }

            if (atomicSqlite || atomicPostgres) {
              return {
                id: uploadedFile.id,
                ownerId: uploadedFile.ownerId,
                projectId: uploadedFile.projectId,
                name: uploadedFile.name,
                contentType: uploadedFile.contentType,
                size: uploadedFile.size,
                createdAt: uploadedFile.createdAt
              };
            }
            return uploadedFile;

          } catch (error) {
            if (atomicSqlite && uploadedFile?.pendingMetadataCommit === true) {
              try {
                const cleanup = await quota.queueOrphanCleanup({
                  fileId: uploadedFile.id,
                  storedName: uploadedFile.storedName,
                  size: uploadedFile.size,
                  contentSha256: uploadedFile.contentSha256
                });
                if (cleanup?.success !== true || cleanup.cleanupQueued !== true) {
                  throw new Error("Orphan cleanup was not durably queued.");
                }
              } catch {
                try {
                  await target.deleteStoredObject(uploadedFile.storedName);
                } catch {
                  throw new FileStorageQuotaIntegrationError(
                    "Upload finalization failed and orphaned remote bytes could not be removed or queued. Manual reconciliation is required.",
                    503,
                    "ORPHAN_CLEANUP_UNCONFIRMED"
                  );
                }
              }
              await cancelReservation(quota, reservationId);
            } else if (atomicPostgres && uploadedFile?.pendingMetadataCommit === true) {
              try {
                await target.deleteStoredObject(uploadedFile.storedName);
              } catch {
                throw new FileStorageQuotaIntegrationError(
                  "Upload finalization failed and the unreferenced PostgreSQL-backed object could not be removed. Manual reconciliation is required.",
                  503,
                  "ORPHAN_CLEANUP_UNCONFIRMED"
                );
              }
              await cancelReservation(quota, reservationId);
            } else if (uploadedFile?.id) {
              // Release the reservation before removing the uncommitted object.
              // The delete path is explicitly told not to release quota itself.
              await cancelReservation(quota, reservationId);
              await rollbackUploadedFile(
                target,
                input.ownerId,
                input.projectId,
                uploadedFile.id,
                reservationId
              );
            } else {
              await cancelReservation(quota, reservationId);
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

          const atomicSqlite =
            target.database && quota.database === target.database &&
            typeof quota.deleteFileAndQueueCleanup === "function";
          const atomicPostgres =
            target.metadataStore &&
            typeof target.metadataStore.schemaName === "string" &&
            target.metadataStore.schemaName === quota.schemaName &&
            typeof quota.deleteFileAndQueueCleanup === "function";

          if (atomicSqlite || atomicPostgres) {
            try {
              return await quota.deleteFileAndQueueCleanup({
                ownerId,
                projectId,
                fileId
              });
            } catch {
              throw new FileStorageQuotaIntegrationError(
                "File metadata, quota, and cleanup intent could not be committed together.",
                503,
                "ATOMIC_FILE_DELETE_FAILED"
              );
            }
          }

          const result = await target.deleteFile(
            ownerId,
            projectId,
            fileId
          );

          if (!result?.success) {
            return result;
          }

          if (existingFile && result.cleanupQueued !== true) {
            if (
              !Number.isSafeInteger(existingFile.size) ||
              existingFile.size < 1
            ) {
              throw new FileStorageQuotaIntegrationError(
                "Deleted file size is invalid. Reconciliation is required.",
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
                throw new Error("Quota release failed.");
              }
            } catch {
              throw new FileStorageQuotaIntegrationError(
                "File deleted, but quota usage could not be updated.",
                503,
                "QUOTA_RELEASE_FAILED"
              );
            }
          }

          return result;
        };
      }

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
