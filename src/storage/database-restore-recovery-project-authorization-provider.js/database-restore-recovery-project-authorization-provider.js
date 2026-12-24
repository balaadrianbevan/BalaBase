/*
 * BALABASE PROJECT RESTORE AUTHORIZATION PROVIDER
 * Version: 1.1.0
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";
import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "../security/security-context.js";
import { PERMISSIONS } from "../security/permissions.js";

export class DatabaseRestoreRecoveryProjectAuthorizationProvider {
  constructor(options = {}) {
    if (
      !options.projectAuthorization ||
      typeof options.projectAuthorization.authorize !== "function"
    ) {
      throw new TypeError("projectAuthorization.authorize is required");
    }

    this.projectAuthorization = options.projectAuthorization;
    this.clock = options.clock ?? Date.now;
    this.maximumLifetimeMs = options.maximumLifetimeMs ?? 300000;

    if (typeof this.clock !== "function") {
      throw new TypeError("clock must be a function");
    }

    if (
      !Number.isSafeInteger(this.maximumLifetimeMs) ||
      this.maximumLifetimeMs <= 0
    ) {
      throw new TypeError("maximumLifetimeMs must be positive");
    }

    if (!PERMISSIONS?.DATABASE_RESTORE) {
      throw new Error("Database restore permission is not configured");
    }
  }

  async #assertProjectPermission(securityContext, projectId, principalId) {
    if (!isTrustedSecurityContext(securityContext)) {
      throw new Error("Trusted security context required");
    }

    if (getTrustedUserId(securityContext) !== principalId) {
      throw new Error("Trusted principal mismatch");
    }

    const access = await this.projectAuthorization.authorize({
      securityContext,
      projectId,
      permission: PERMISSIONS.DATABASE_RESTORE
    });

    if (
      !access ||
      access.authorized !== true ||
      access.userId !== principalId ||
      access.projectId !== projectId
    ) {
      throw new Error("Project restore permission denied");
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

    if (!isTrustedSecurityContext(securityContext)) {
      throw new Error("Trusted security context required");
    }

    const principalId = getTrustedUserId(securityContext);

    if (
      typeof principalId !== "string" ||
      !principalId.trim()
    ) {
      throw new Error("Authenticated principal required");
    }

    if (
      typeof projectId !== "string" ||
      !projectId.trim() ||
      typeof resourceId !== "string" ||
      !resourceId.trim()
    ) {
      throw new Error("Project and resource scope are required");
    }

    if (
      action !== "database.restore" ||
      typeof operatorReference !== "string" ||
      !operatorReference.trim()
    ) {
      throw new Error("Invalid restore authorization request");
    }

    await this.#assertProjectPermission(
      securityContext,
      projectId,
      principalId
    );

    const issuedAt = this.clock();

    if (
      !Number.isSafeInteger(issuedAt) ||
      !Number.isSafeInteger(issuedAt + this.maximumLifetimeMs)
    ) {
      throw new Error("Invalid authorization time range");
    }

    return Object.freeze({
      authorized: true,
      authorizationId: randomUUID(),
      principalId,
      action,
      resourceId,
      projectId,
      operatorReference,
      issuedAt,
      expiresAt: issuedAt + this.maximumLifetimeMs
    });
  }

  async verify(decision, request = {}) {
    if (
      !decision ||
      decision.authorized !== true ||
      typeof decision.authorizationId !== "string" ||
      !decision.authorizationId.trim()
    ) {
      return false;
    }

    if (
      decision.principalId !== request.principalId ||
      decision.projectId !== request.projectId ||
      decision.resourceId !== request.resourceId ||
      decision.action !== request.action ||
      decision.operatorReference !== request.operatorReference
    ) {
      return false;
    }

    if (
      !Number.isSafeInteger(decision.issuedAt) ||
      !Number.isSafeInteger(decision.expiresAt) ||
      decision.expiresAt <= decision.issuedAt ||
      decision.expiresAt - decision.issuedAt > this.maximumLifetimeMs
    ) {
      return false;
    }

    const now = this.clock();

    if (
      !Number.isSafeInteger(now) ||
      decision.issuedAt > now ||
      decision.expiresAt <= now
    ) {
      return false;
    }

    try {
      await this.#assertProjectPermission(
        request.securityContext,
        decision.projectId,
        decision.principalId
      );
      return true;
    } catch {
      return false;
    }
  }
}
