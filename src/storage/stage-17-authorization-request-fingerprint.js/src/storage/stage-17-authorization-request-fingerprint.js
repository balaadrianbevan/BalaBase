/*
 * BALABASE AUTHORIZATION REQUEST FINGERPRINT
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

export class Stage17AuthorizationRequestFingerprint {
  create(request = {}) {
    const fields = [
      "principalId",
      "projectId",
      "resourceId",
      "action",
      "operatorReference"
    ];

    const normalized = {};

    for (const field of fields) {
      const value = request[field];

      if (
        typeof value !== "string" ||
        !value.trim()
      ) {
        throw new TypeError(`${field} is required`);
      }

      normalized[field] = value.trim();
    }

    const canonical = JSON.stringify(normalized);

    return createHash("sha256")
      .update(canonical, "utf8")
      .digest("hex");
  }

  matches(request, expectedFingerprint) {
    if (
      typeof expectedFingerprint !== "string" ||
      !/^[a-f0-9]{64}$/i.test(expectedFingerprint)
    ) {
      return false;
    }

    return this.create(request) ===
      expectedFingerprint.toLowerCase();
  }
}
