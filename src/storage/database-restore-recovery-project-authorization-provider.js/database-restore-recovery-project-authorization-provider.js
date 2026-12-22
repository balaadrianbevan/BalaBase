
/*
 * BALABASE PROJECT RESTORE AUTHORIZATION PROVIDER
 * Version: 1.0.0
 *
 * Connects database restore authorization to BalaBase's
 * trusted project authorization system.
 *
 * Authorization is deny-by-default.
 * Request-supplied user identities are never trusted.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "../security/security-context.js";

import {
  PERMISSIONS,
  hasPermission
} from "../security/permissions.js";

export class DatabaseRestoreRecoveryProjectAuthorizationProvider {
  constructor(options = {}) {
    if (
      !options.projectAuthorization ||
      typeof options.projectAuthorization.authorize !== "function"
    ) {
      throw new TypeError(
        "projectAuthorization.authorize is required"
      );
    }

    if (typeof options.clock !== "function" &&
        options.clock !== undefined) {
      throw new TypeError("clock must be a function");
    }

    this.projectAuthorization = options.projectAuthorization;
    this.clock = options.clock ?? Date.now;
    this.maximumLifetimeMs = options.maximumLifetimeMs ?? 300000;

    if (
      !Number.isSafeInteger(this.maximumLifetimeMs) ||
      this.maximumLifetimeMs <= 0
    ) {
      throw new TypeError("maximumLifetimeMs must be positive");
    }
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

    if (!principalId) {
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

    if (action !== "database.restore") {
      throw new Error("Unsupported restore authorization action");
    }

    if (
      typeof operatorReference !== "string" ||
      !operatorReference.trim()
    ) {
      throw new Error("Operator reference is required");
    }

    const permission = PERMISSIONS.DATABASE_RESTORE;

    if (!permission) {
      throw new Error("Database restore permission is not configured");
    }

    const access = await this.projectAuthorization.authorize({
      securityContext,
      projectId,
      permission
    });

    if (!access || access.authorized !== true) {
      throw new Error("Project restore permission denied");
    }

    if (access.userId !== principalId || access.projectId !== projectId) {
      throw new Error("Project authorization scope mismatch");
    }

    const now = this.clock();

    if (!Number.isSafeInteger(now)) {
      throw new Error("Invalid authorization clock");
    }

    const decision = Object.freeze({
      authorized: true,
      authorizationId: randomUUID(),
      principalId,
      action,
      resourceId,
      projectId,
      operatorReference,
      issuedAt: now,
      expiresAt: now + this.maximumLifetimeMs
    });

    return decision;
  }

  async verify(decision, request = {}) {
    if (!decision || decision.authorized !== true) {
      return false;
    }

    if (
      typeof decision.authorizationId !== "string" ||
      typeof decision.principalId !== "string" ||
      typeof decision.projectId !== "string" ||
      typeof decision.resourceId !== "string"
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

    const now = this.clock();

    return (
      Number.isSafeInteger(decision.issuedAt) &&
      Number.isSafeInteger(decision.expiresAt) &&
      decision.issuedAt <= now &&
      decision.expiresAt > now &&
      decision.expiresAt - decision.issuedAt <= this.maximumLifetimeMs
    );
  }
}
