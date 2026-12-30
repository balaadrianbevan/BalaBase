/*
 * BALABASE AUTHORIZATION EVIDENCE SERIALIZER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17AuthorizationEvidenceSerializer {
  serialize(evidence = {}) {
    if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
      throw new TypeError("Evidence must be an object");
    }

    const allowed = [
      "authorizationId",
      "principalId",
      "projectId",
      "resourceId",
      "action",
      "operatorReference",
      "issuedAt",
      "expiresAt",
      "consumedAt",
      "evidenceReference"
    ];

    const result = {};

    for (const key of allowed) {
      const value = evidence[key];

      if (value === undefined || value === null) {
        continue;
      }

      if (
        ["issuedAt", "expiresAt", "consumedAt"].includes(key)
      ) {
        if (!Number.isSafeInteger(value)) {
          throw new TypeError(`Invalid ${key}`);
        }

        result[key] = value;
        continue;
      }

      if (typeof value !== "string" || !value.trim()) {
        throw new TypeError(`Invalid ${key}`);
      }

      if (value.length > 2048) {
        throw new Error(`${key} exceeds maximum length`);
      }

      result[key] = value.trim();
    }

    for (const key of [
      "authorizationId",
      "principalId",
      "projectId",
      "resourceId",
      "action",
      "operatorReference"
    ]) {
      if (!result[key]) {
        throw new TypeError(`${key} is required`);
      }
    }

    if (
      result.issuedAt !== undefined &&
      result.expiresAt !== undefined &&
      result.expiresAt <= result.issuedAt
    ) {
      throw new Error("Invalid evidence validity interval");
    }

    return JSON.stringify(result);
  }

  deserialize(serialized) {
    if (typeof serialized !== "string" || !serialized.trim()) {
      throw new TypeError("Serialized evidence is required");
    }

    const parsed = JSON.parse(serialized);

    // Revalidate to reject unsupported or malformed fields.
    const normalized = JSON.parse(this.serialize(parsed));

    return Object.freeze(normalized);
  }
}
