
/*
 * BALABASE RECOVERY AUTHORIZATION AUDIT EXPORT
 * Version: 1.0.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { createHash, timingSafeEqual } from "node:crypto";

export class RecoveryAuthorizationAuditExportError extends Error {
  constructor(message, code = "AUDIT_EXPORT_ERROR") {
    super(message);
    this.name = "RecoveryAuthorizationAuditExportError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuthorizationAuditExportError(message, code);
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value && typeof value === "object") {
    const result = {};

    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) {
        fail("Undefined values cannot be exported.", "INVALID_EXPORT_DATA");
      }
      result[key] = canonicalize(value[key]);
    }

    return result;
  }

  if (
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    fail("Unsupported value in audit export.", "INVALID_EXPORT_DATA");
  }

  return value;
}

function digest(value) {
  const serialized = JSON.stringify(canonicalize(value));

  return createHash("sha256")
    .update(serialized)
    .digest("hex");
}

function validAuditTrail(auditTrail) {
  return (
    auditTrail &&
    auditTrail.readOnly === true &&
    auditTrail.integrity?.valid === true &&
    Array.isArray(auditTrail.events) &&
    auditTrail.request &&
    auditTrail.pagination
  );
}

export class DatabaseShardMigrationRecoveryAuthorizationAuditExport {
  create(auditTrail) {
    if (!validAuditTrail(auditTrail)) {
      fail(
        "A validated read-only audit trail is required.",
        "UNVALIDATED_AUDIT_TRAIL"
      );
    }

    const payload = canonicalize({
      format: "BALABASE_RECOVERY_AUTHORIZATION_AUDIT",
      formatVersion: 1,
      generatedAt: new Date().toISOString(),
      auditTrail
    });

    const sha256 = digest(payload);

    return Object.freeze({
      ...payload,
      integrity: Object.freeze({
        algorithm: "SHA-256",
        digest: sha256
      })
    });
  }

  verify(exported) {
    if (
      !exported ||
      exported.format !== "BALABASE_RECOVERY_AUTHORIZATION_AUDIT" ||
      exported.formatVersion !== 1 ||
      exported.integrity?.algorithm !== "SHA-256" ||
      typeof exported.integrity.digest !== "string" ||
      !/^[a-f0-9]{64}$/.test(exported.integrity.digest)
    ) {
      return Object.freeze({
        valid: false,
        reason: "INVALID_EXPORT_FORMAT"
      });
    }

    const { integrity, ...payload } = exported;
    const expected = digest(payload);
    const actualBuffer = Buffer.from(integrity.digest, "hex");
    const expectedBuffer = Buffer.from(expected, "hex");

    const valid =
      actualBuffer.length === expectedBuffer.length &&
      timingSafeEqual(actualBuffer, expectedBuffer);

    return Object.freeze({
      valid,
      reason: valid ? "DIGEST_MATCH" : "DIGEST_MISMATCH"
    });
  }

  serialize(exported) {
    const verification = this.verify(exported);

    if (!verification.valid) {
      fail("Audit export failed integrity verification.", "EXPORT_INTEGRITY_FAILED");
    }

    return JSON.stringify(canonicalize(exported), null, 2);
  }
}
