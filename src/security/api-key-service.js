/*
 * BALABASE PROJECT API KEY SERVICE
 * Credentials are shown once; only SHA-256 hashes are stored.
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { PERMISSIONS } from "./permissions.js";

const ALLOWED_SCOPES = new Set([
  "database:read", "database:write",
  "storage:read", "storage:write",
  "realtime:subscribe", "realtime:publish",
  "functions:read", "functions:invoke",
  "ai:use"
]);
const hashToken = token => createHash("sha256").update(token).digest("hex");
function normalizeUsageRoute(route) {
  if (typeof route !== "string" || !route.startsWith("/") || route.length > 256) {
    throw new ApiKeyServiceError("Invalid API usage route.", "INVALID_API_USAGE_ROUTE");
  }
  // Usage telemetry must never persist query parameters or fragments:
  // callers may include credentials, reset tokens, email addresses or other
  // user-controlled values there. Keep only the normalized URL path.
  const pathname = route.split(/[?#]/, 1)[0];
  return pathname
    // Redact one path component following credential-bearing route markers.
    // Reset/verification/invitation tokens must not be persisted in telemetry.
    .replace(/\\/(password-reset|reset-password|verify-email|email-verification|verification|invite|invitation|token|tokens|secret|secrets|credential|credentials)\\/[^/]+/gi, "/$1/:redacted")
    // Also redact email addresses and UUID-like or high-entropy path values.
    .replace(/\\/[^/]*@[^/]*(?=\\/|$)/g, "/:redacted")
    .replace(/\\/[0-9a-f]{8}-[0-9a-f-]{27,}\\b/gi, "/:id")
    .replace(/\\/[A-Za-z0-9_-]{32,}(?=\\/|$)/g, "/:redacted")
    .replace(new RegExp("(/projects/)[^/]+", "g"), "$1:projectId")
    .replace(new RegExp("(/collections/)[^/]+", "g"), "$1:collectionId")
    .replace(new RegExp("(/records/)[^/]+", "g"), "$1:recordId")
    .replace(new RegExp("(/files/)[^/]+", "g"), "$1:fileId")
}


export class ApiKeyServiceError extends Error {
  constructor(message, code, status = 400) {
    super(message); this.name = "ApiKeyServiceError"; this.code = code; this.status = status;
  }
}

export class BalaBaseApiKeyService {
  constructor({ store, projectAuthorization }) {
    if (!store || typeof store.create !== "function" ||
        !projectAuthorization || typeof projectAuthorization.requireAccess !== "function") {
      throw new TypeError("A valid API key store and project authorization service are required.");
    }
    this.store = store;
    this.projectAuthorization = projectAuthorization;
  }

  async requireOwner(securityContext, projectId) {
    try {
      const access = await this.projectAuthorization.requireAccess({
        securityContext, projectId, permission: PERMISSIONS.API_KEY_MANAGE
      });
      if (access.role !== "owner") throw new ApiKeyServiceError("Only project owners can manage API keys.", "OWNER_REQUIRED", 403);
      return access;
    } catch (error) {
      if (error instanceof ApiKeyServiceError) throw error;
      throw new ApiKeyServiceError("Project access denied.", error?.code || "PROJECT_ACCESS_DENIED", 403);
    }
  }

  async create({ securityContext, projectId, name, scopes, expiresAt = null }) {
    await this.requireOwner(securityContext, projectId);
    if (typeof name !== "string" || name.trim().length < 1 || name.trim().length > 80) {
      throw new ApiKeyServiceError("API key name must contain 1–80 characters.", "INVALID_API_KEY_NAME");
    }
    if (!Array.isArray(scopes) || scopes.length < 1 || scopes.length > ALLOWED_SCOPES.size ||
        new Set(scopes).size !== scopes.length || scopes.some(scope => !ALLOWED_SCOPES.has(scope))) {
      throw new ApiKeyServiceError("One or more API key scopes are invalid.", "INVALID_API_KEY_SCOPES");
    }
    const now = Date.now();
    if (expiresAt !== null && (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 366 * 86400000)) {
      throw new ApiKeyServiceError("Expiry must be within the next 366 days.", "INVALID_API_KEY_EXPIRY");
    }
    const token = "bb_live_" + randomBytes(32).toString("base64url");
    const tokenPrefix = token.slice(0, 16);
    const record = this.store.create({
      id: randomUUID(), projectId, name: name.trim(), tokenPrefix,
      tokenHash: hashToken(token), scopes, createdAt: now, expiresAt
    });
    return { key: { id: record.id, projectId, name: record.name, tokenPrefix, scopes, createdAt: now, expiresAt }, token };
  }

  async list({ securityContext, projectId }) {
    await this.requireOwner(securityContext, projectId);
    return this.store.listForProject(projectId);
  }

  async revoke({ securityContext, projectId, keyId }) {
    await this.requireOwner(securityContext, projectId);
    const revoked = this.store.revoke(keyId, projectId);
    if (!revoked) throw new ApiKeyServiceError("API key not found.", "API_KEY_NOT_FOUND", 404);
    return { success: true };
  }

  recordUsage({ keyId, projectId, method, route, createdAt = Date.now() }) {
    this.store.recordUsage({ id: randomUUID(), keyId, projectId, method, route: normalizeUsageRoute(route), createdAt });
  }

  async usage({ securityContext, projectId, keyId, since = 0, limit = 100 }) {
    await this.requireOwner(securityContext, projectId);
    const key = this.store.getById(keyId, projectId);
    if (!key) throw new ApiKeyServiceError("API key not found.", "API_KEY_NOT_FOUND", 404);
    return this.store.getUsageSummary(projectId, keyId, since, limit);
  }

  verify(token, { projectId, requiredScope } = {}) {
    if (typeof token !== "string" || !/^bb_live_[A-Za-z0-9_-]{43}$/.test(token) ||
        typeof projectId !== "string" || !projectId ||
        !ALLOWED_SCOPES.has(requiredScope)) return null;
    const prefix = token.slice(0, 16);
    const row = this.store.getByPrefix(prefix);
    if (!row || row.project_id !== projectId || row.revoked_at !== null ||
        (row.expires_at !== null && row.expires_at <= Date.now())) return null;
    if (typeof row.token_hash !== "string" || !/^[a-f0-9]{64}$/i.test(row.token_hash)) return null;
    const expected = Buffer.from(row.token_hash, "hex");
    const actual = Buffer.from(hashToken(token), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    let scopes;
    try { scopes = JSON.parse(row.scopes_json); } catch { return null; }
    if (!Array.isArray(scopes) || !scopes.includes(requiredScope)) return null;
    this.store.markUsed(row.id);
    return { keyId: row.id, projectId: row.project_id, scopes };
  }
}
