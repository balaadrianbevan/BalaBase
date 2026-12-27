/*
 * BALABASE AUTHORIZATION AUDIT HASH
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

export class AuthorizationAuditHash {
  static calculate(previousHash, eventJson) {
    if (
      typeof previousHash !== "string" ||
      typeof eventJson !== "string"
    ) {
      throw new TypeError("Audit hash inputs must be strings");
    }

    return createHash("sha256")
      .update(previousHash)
      .update("\n")
      .update(eventJson)
      .digest("hex");
  }

  static isValidHash(value) {
    return (
      typeof value === "string" &&
      /^[a-f0-9]{64}$/.test(value)
    );
  }
}
