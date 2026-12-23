/*
 * BALABASE AUTHORIZATION EVIDENCE VALIDATOR
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationEvidenceValidator {
  validate(evidence = {}) {
    if (!evidence || typeof evidence !== "object") {
      throw new TypeError("Evidence must be an object");
    }

    const required = [
      "authorizationId",
      "principalId",
      "projectId",
      "operatorReference"
    ];

    for (const field of required) {
      if (
        typeof evidence[field] !== "string" ||
        !evidence[field].trim()
      ) {
        throw new TypeError(`${field} is required`);
      }
    }

    if (
      evidence.authorizationId.length > 256 ||
      evidence.principalId.length > 256 ||
      evidence.projectId.length > 256 ||
      evidence.operatorReference.length > 512
    ) {
      throw new Error("Authorization evidence exceeds limits");
    }

    if (
      evidence.issuedAt !== undefined &&
      !Number.isSafeInteger(evidence.issuedAt)
    ) {
      throw new TypeError("Invalid evidence issuedAt");
    }

    if (
      evidence.expiresAt !== undefined &&
      !Number.isSafeInteger(evidence.expiresAt)
    ) {
      throw new TypeError("Invalid evidence expiresAt");
    }

    if (
      evidence.issuedAt !== undefined &&
      evidence.expiresAt !== undefined &&
      evidence.expiresAt <= evidence.issuedAt
    ) {
      throw new Error("Evidence validity interval is invalid");
    }

    return Object.freeze({
      authorizationId: evidence.authorizationId.trim(),
      principalId: evidence.principalId.trim(),
      projectId: evidence.projectId.trim(),
      operatorReference: evidence.operatorReference.trim(),
      issuedAt: evidence.issuedAt ?? null,
      expiresAt: evidence.expiresAt ?? null
    });
  }
}
