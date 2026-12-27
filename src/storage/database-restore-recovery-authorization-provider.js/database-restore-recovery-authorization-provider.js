/*
 * BALABASE RESTORE RECOVERY AUTHORIZATION PROVIDER
 * Version: 1.2.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "../security/security-context.js";

import {
  PERMISSIONS
} from "../security/permissions.js";

export class DatabaseRestoreRecoveryProjectAuthorizationProvider {
  constructor(options = {}) {
    const {
      projectAuthorization,
      clock = () => Date.now(),
      maximumLifetimeMs = 300000
    } = options;

    if (
      !projectAuthorization ||
      typeof projectAuthorization.authorize !== "function"
    ) {
      throw new TypeError(
        "projectAuthorization.authorize is required."
      );
    }

    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function.");
    }

    if (
      !Number.isSafeInteger(maximumLifetimeMs) ||
      maximumLifetimeMs < 1000
    ) {
      throw new RangeError("maximumLifetimeMs must be at least 1000.");
    }

    this.projectAuthorization = projectAuthorization;
    this.clock = clock;
    this.maximumLifetimeMs = maximumLifetimeMs;
  }

  #assertTrustedPrincipal(securityContext) {
    if (!isTrustedSecurityContext(securityContext)) {
      throw new Error("A trusted security context is required.");
    }

    const principalId = getTrustedUserId(securityContext);

    if (typeof principalId !== "string" || !principalId) {
      throw new Error("The trusted principal could not be resolved.");
    }

    return principalId;
  }

  async #assertProjectPermission(
    securityContext,
    projectId,
    principalId
  ) {
    if (!projectId || typeof projectId !== "string") {
      throw new TypeError("projectId is required.");
    }

    const result = await this.projectAuthorization.authorize({
      securityContext,
      projectId,
      permission: PERMISSIONS.DATABASE_RESTORE
    });

    if (
      !result ||
      result.authorized !== true ||
      result.userId !== principalId ||
      result.projectId !== projectId
    ) {
      throw new Error("Database restore permission was denied.");
    }

    return true;
  }

  async authorize(request = {}) {
    const {
      securityContext,
      projectId,
      resourceId,
      action,
      operatorReference
    } = request;

    const principalId =
      this.#assertTrustedPrincipal(securityContext);

    if (action !== "database.restore") {
      throw new Error("Unsupported authorization action.");
    }

    if (
      typeof operatorReference !== "string" ||
      !operatorReference.trim() ||
      operatorReference.length > 200
    ) {
      throw new TypeError("A valid operatorReference is required.");
    }

    if (
      typeof resourceId !== "string" ||
      !resourceId.trim() ||
      resourceId.length > 1024
    ) {
      throw new TypeError("A valid resourceId is required.");
    }

    await this.#assertProjectPermission(
      securityContext,
      projectId,
      principalId
    );

    const issuedAt = this.clock();

    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) {
      throw new Error("Invalid authorization clock.");
    }

    return Object.freeze({
      authorized: true,
      authorizationId: randomUUID(),
      principalId,
      action,
      resourceId,
      projectId,
      operatorReference: operatorReference.trim(),
      issuedAt,
      expiresAt: issuedAt + this.maximumLifetimeMs
    });
  }

  async verify(decision, request = {}) {
    try {
      if (!decision || decision.authorized !== true) {
        return false;
      }

      const principalId =
        this.#assertTrustedPrincipal(request.securityContext);

      const now = this.clock();

      if (
        decision.principalId !== principalId ||
        decision.projectId !== request.projectId ||
        decision.resourceId !== request.resourceId ||
        decision.action !== "database.restore" ||
        !Number.isSafeInteger(decision.issuedAt) ||
        !Number.isSafeInteger(decision.expiresAt) ||
        decision.expiresAt <= now ||
        decision.issuedAt > now ||
        decision.expiresAt - decision.issuedAt >
          this.maximumLifetimeMs
      ) {
        return false;
      }

      await this.#assertProjectPermission(
        request.securityContext,
        request.projectId,
        principalId
      );

      return true;
    } catch {
      return false;
    }
  }
}
