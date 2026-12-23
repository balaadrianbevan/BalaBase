/*
 * BALABASE AUTHORIZATION POLICY SNAPSHOT
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

export class Stage17AuthorizationPolicySnapshot {
  constructor(options = {}) {
    this.clock = options.clock ?? Date.now;

    if (typeof this.clock !== "function") {
      throw new TypeError("Clock must be a function");
    }
  }

  create(policy = {}) {
    if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
      throw new TypeError("Policy must be an object");
    }

    const permissions = policy.permissions;

    if (
      !Array.isArray(permissions) ||
      permissions.length === 0 ||
      permissions.some(
        value => typeof value !== "string" || !value.trim()
      )
    ) {
      throw new TypeError("Valid permissions are required");
    }

    const createdAt = this.clock();

    if (!Number.isSafeInteger(createdAt)) {
      throw new Error("Invalid policy clock");
    }

    const canonical = {
      version: 1,
      policyId: this.requireText(policy.policyId, "policyId"),
      projectId: this.requireText(policy.projectId, "projectId"),
      permissions: [...new Set(
        permissions.map(value => value.trim())
      )].sort(),
      createdAt
    };

    const digest = createHash("sha256")
      .update(JSON.stringify(canonical), "utf8")
      .digest("hex");

    return Object.freeze({
      ...canonical,
      permissions: Object.freeze(canonical.permissions),
      digest
    });
  }

  verify(snapshot) {
    if (!snapshot || typeof snapshot !== "object") {
      return false;
    }

    try {
      const canonical = {
        version: snapshot.version,
        policyId: this.requireText(snapshot.policyId, "policyId"),
        projectId: this.requireText(snapshot.projectId, "projectId"),
        permissions: [...snapshot.permissions].sort(),
        createdAt: snapshot.createdAt
      };

      if (
        canonical.version !== 1 ||
        !Number.isSafeInteger(canonical.createdAt) ||
        !Array.isArray(snapshot.permissions) ||
        snapshot.permissions.some(
          value => typeof value !== "string" || !value.trim()
        )
      ) {
        return false;
      }

      const digest = createHash("sha256")
        .update(JSON.stringify(canonical), "utf8")
        .digest("hex");

      return digest === snapshot.digest;
    } catch {
      return false;
    }
  }

  requireText(value, name) {
    if (typeof value !== "string" || !value.trim()) {
      throw new TypeError(`${name} is required`);
    }

    return value.trim();
  }
}
