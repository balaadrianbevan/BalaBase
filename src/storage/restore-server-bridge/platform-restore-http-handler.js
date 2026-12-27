/*
 * BALABASE PLATFORM RESTORE HTTP HANDLER
 * Version: 1.0.0
 * Dedicated platform-operator endpoint; never uses project membership.
 * FOR THE GLORY OF YAHUAH
 */
import { getTrustedUserId } from "../../security/security-context.js";

const ROUTE = "/api/platform/database/restore";
const LATEST_BACKUP_SET_ROUTE = "/api/platform/database/backup-sets/latest";
const ACTION = "platform.database.restore";
const CONFIRMATION = "RESTORE_ALL_DATABASES";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;

function send(response, status, body) {
  if (response.headersSent || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(body));
}

function cookieValue(request, name) {
  const header = request?.headers?.cookie;
  if (typeof header !== "string") return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value || null;
    }
  }
  return null;
}

async function readJson(request, maximumBytes) {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maximumBytes) {
    const error = new Error("Request body is too large.");
    error.status = 413;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maximumBytes) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(bytes);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("A valid JSON request body is required.");
    error.status = 400;
    throw error;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const error = new Error("A JSON object is required.");
    error.status = 400;
    throw error;
  }
  return parsed;
}

function validateEnvelope(body) {
  const allowed = new Set([
    "backupSetId",
    "backupSetSha256",
    "operatorReference",
    "confirmation"
  ]);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      const error = new Error("Unsupported platform restore request field.");
      error.status = 400;
      throw error;
    }
  }
  if (typeof body.backupSetId !== "string" || !UUID.test(body.backupSetId)) {
    const error = new Error("A valid backup-set ID is required.");
    error.status = 400;
    throw error;
  }
  if (typeof body.backupSetSha256 !== "string" || !SHA256.test(body.backupSetSha256)) {
    const error = new Error("A valid backup-set SHA-256 is required.");
    error.status = 400;
    throw error;
  }
  if (typeof body.operatorReference !== "string" || !body.operatorReference.trim() || body.operatorReference.length > 200) {
    const error = new Error("A valid operator reference is required.");
    error.status = 400;
    throw error;
  }
  if (body.confirmation !== CONFIRMATION) {
    const error = new Error("Explicit platform-wide restore confirmation is required.");
    error.status = 400;
    throw error;
  }
  return Object.freeze({
    backupSetId: body.backupSetId,
    backupSetSha256: body.backupSetSha256.toLowerCase(),
    operatorReference: body.operatorReference.trim(),
    confirmation: CONFIRMATION
  });
}

export class PlatformRestoreHttpHandler {
  constructor(options = {}) {
    for (const name of ["securityContextAuthenticator", "authorizationLifecycle", "coordinator", "allowedOrigin", "recordExecution", "isPlatformOperator", "getLatestBackupSet"]) {
      if (!options[name]) throw new TypeError(name + " is required.");
    }
    if (typeof options.securityContextAuthenticator.authenticateSession !== "function" ||
        typeof options.authorizationLifecycle.authorize !== "function" ||
        typeof options.coordinator.restore !== "function" ||
        typeof options.recordExecution !== "function" ||
        typeof options.isPlatformOperator !== "function" ||
        typeof options.getLatestBackupSet !== "function") {
      throw new TypeError("Platform restore handler dependencies are invalid.");
    }
    if (typeof options.allowedOrigin !== "string" || new URL(options.allowedOrigin).origin !== options.allowedOrigin) {
      throw new TypeError("An exact allowed origin is required.");
    }
    this.securityContextAuthenticator = options.securityContextAuthenticator;
    this.authorizationLifecycle = options.authorizationLifecycle;
    this.coordinator = options.coordinator;
    this.allowedOrigin = options.allowedOrigin;
    this.recordExecution = options.recordExecution;
    this.isPlatformOperator = options.isPlatformOperator;
    this.getLatestBackupSet = options.getLatestBackupSet;
    this.maximumBodyBytes = options.maximumBodyBytes ?? 65536;
    this.cookieName = options.secureCookies === true ? "__Host-balabase_session" : "balabase_session";
    if (!Number.isSafeInteger(this.maximumBodyBytes) || this.maximumBodyBytes < 1024 || this.maximumBodyBytes > 1048576) {
      throw new TypeError("Invalid platform restore request body limit.");
    }
  }

  async handle(request, response) {
    let pathname;
    try { pathname = new URL(request.url, "http://localhost").pathname; }
    catch { send(response, 400, { success: false, error: "Invalid request URL." }); return true; }
    if (pathname === LATEST_BACKUP_SET_ROUTE) {
      if (request.method !== "GET") {
        send(response, 405, { success: false, error: "Method not allowed." });
        return true;
      }
      if (request.headers.origin !== this.allowedOrigin) {
        send(response, 403, { success: false, error: "Request origin is not allowed." });
        return true;
      }
      try {
        const token = cookieValue(request, this.cookieName);
        if (!token) {
          send(response, 401, { success: false, error: "Authentication is required." });
          return true;
        }
        const securityContext = await this.securityContextAuthenticator.authenticateSession(token);
        if (!getTrustedUserId(securityContext) || this.isPlatformOperator(securityContext) !== true) {
          send(response, 403, { success: false, error: "Platform operator authorization failed." });
          return true;
        }
        const backupSet = await this.getLatestBackupSet();
        if (!backupSet) {
          send(response, 404, { success: false, error: "No verified remote backup set is available.", code: "BACKUP_SET_NOT_FOUND" });
          return true;
        }
        send(response, 200, { success: true, backupSet });
      } catch {
        send(response, 503, { success: false, error: "Backup-set discovery is unavailable." });
      }
      return true;
    }
    if (pathname !== ROUTE) return false;
    if (request.method !== "POST") {
      send(response, 405, { success: false, error: "Method not allowed." });
      return true;
    }
    if (request.headers.origin !== this.allowedOrigin) {
      send(response, 403, { success: false, error: "Request origin is not allowed." });
      return true;
    }
    if (!String(request.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      send(response, 415, { success: false, error: "Content-Type must be application/json." });
      return true;
    }

    let authorization = null;
    let requestData = null;
    let principalId = null;
    try {
      const body = await readJson(request, this.maximumBodyBytes);
      requestData = validateEnvelope(body);
      try {
        this.coordinator.validateRequest({
          backupSetId: requestData.backupSetId,
          backupSetSha256: requestData.backupSetSha256
        });
      } catch (validationError) {
        validationError.status = 400;
        throw validationError;
      }
      const token = cookieValue(request, this.cookieName);
      if (!token) {
        const error = new Error("Authentication is required.");
        error.status = 401;
        throw error;
      }
      const securityContext = await this.securityContextAuthenticator.authenticateSession(token);
      principalId = getTrustedUserId(securityContext);
      if (!principalId) {
        const error = new Error("Authentication is required.");
        error.status = 401;
        throw error;
      }

      const resourceId = "platform:all-registered-databases:" + requestData.backupSetId + ":" + requestData.backupSetSha256;
      authorization = await this.authorizationLifecycle.authorize({
        principalId,
        action: ACTION,
        resourceId,
        projectId: null,
        operatorReference: requestData.operatorReference,
        confirmation: requestData.confirmation,
        securityContext
      });

      const result = await this.coordinator.restore({
        request: {
          backupSetId: requestData.backupSetId,
          backupSetSha256: requestData.backupSetSha256
        },
        authorization
      });
      await this.recordExecution({
        success: true,
        authorization,
        resourceId
      });
      send(response, 200, { success: true, result });
    } catch (error) {
      if (authorization && requestData) {
        try {
          await this.recordExecution({
            success: false,
            authorization,
            resourceId: "platform:all-registered-databases:" + requestData.backupSetId + ":" + requestData.backupSetSha256,
            reason: String(error?.message ?? "Platform restore failed").slice(0, 400)
          });
        } catch {}
      }
      const status = Number.isInteger(error?.status) ? error.status :
        /authorization denied|authorization verification failed|authorization request validation failed/i.test(String(error?.message)) ? 403 : 502;
      send(response, status, {
        success: false,
        error: status >= 500 ? "Platform restore could not be completed." : error.message
      });
    }
    return true;
  }
}
