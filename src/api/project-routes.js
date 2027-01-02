
/*
 * BALABASE PROJECT MANAGEMENT API
 * Module: Trusted Project Creation, Retrieval, Updates and Deletion
 * Version: 1.1.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Requires a trusted security context.
 * - Never trusts client-supplied user IDs.
 * - Never trusts client-supplied roles.
 * - Project authorization is permission-first.
 * - Denies access when identity verification fails.
 */

import { PERMISSIONS } from "../security/permissions.js";
import { assertJsonDataContractSchema, validateJsonDataContract } from "../contracts/json-data-contract.js";

import {
  getTrustedUserId
} from "../security/security-context.js";

const MAX_BODY_SIZE = 16 * 1024;

const INVALID_SESSION_CODES = new Set([
  "INVALID_SESSION_TOKEN",
  "INVALID_SESSION",
  "SESSION_EXPIRED",
  "INVALID_SESSION_IDENTITY"
]);

export class ProjectRouteError extends Error {
  constructor(
    message,
    status = 400,
    code = "PROJECT_API_ERROR"
  ) {
    super(message);

    this.name = "ProjectRouteError";
    this.status = status;
    this.code = code;
  }
}

function sendJSON(response, status, data) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });

  response.end(JSON.stringify(data));
}

function getSessionCookie(request) {
  const cookieHeader = request.headers.cookie || "";

  return cookieHeader
    .split(";")
    .map(part => part.trim())
    .find(part =>
      part.startsWith("balabase_session=") ||
      part.startsWith("__Host-balabase_session=")
    );
}

function validateId(value, label) {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > 128 ||
    value.includes("/") ||
    value.includes("\\") ||
    value.split("").some(character => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    throw new ProjectRouteError(
      `Invalid ${label}.`,
      400,
      "INVALID_IDENTIFIER"
    );
  }

  return value.trim();
}

async function readJSON(request) {
  const contentType =
    request.headers["content-type"] || "";

  if (
    !contentType.toLowerCase().startsWith(
      "application/json"
    )
  ) {
    throw new ProjectRouteError(
      "Content-Type must be application/json.",
      415,
      "UNSUPPORTED_MEDIA_TYPE"
    );
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > MAX_BODY_SIZE) {
      throw new ProjectRouteError(
        "Request body is too large.",
        413,
        "BODY_TOO_LARGE"
      );
    }

    chunks.push(chunk);
  }

  try {
    const body = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      throw new Error("Invalid body.");
    }

    return body;

  } catch {
    throw new ProjectRouteError(
      "Invalid JSON request body.",
      400,
      "INVALID_JSON"
    );
  }
}

function decodeProjectId(value) {
  try {
    return validateId(
      decodeURIComponent(value),
      "project ID"
    );

  } catch (error) {
    if (error instanceof ProjectRouteError) {
      throw error;
    }

    throw new ProjectRouteError(
      "Invalid project ID.",
      400,
      "INVALID_PROJECT_ID"
    );
  }
}

function authorizationStatus(error) {
  const code = String(
    error.code || ""
  ).toUpperCase();

  if (code.includes("NOT_FOUND")) return 404;

  if (
    code.includes("UNAVAILABLE") ||
    code.includes("LOOKUP_FAILED") ||
    code.includes("VERIFICATION_FAILED")
  ) {
    return 503;
  }

  if (
    code.includes("INVALID_SECURITY_CONTEXT") ||
    code.includes("IDENTITY_VERIFICATION_FAILED")
  ) {
    return 401;
  }

  return 403;
}

function authenticationStatus(error) {
  if (
    INVALID_SESSION_CODES.has(error.code)
  ) {
    return 401;
  }

  if (
    error.status === 503 ||
    error.code === "SESSION_VERIFICATION_FAILED" ||
    error.code === "SECURITY_CONTEXT_UNAVAILABLE"
  ) {
    return 503;
  }

  return 401;
}

function sendAuthenticationError(response, error) {
  const status = authenticationStatus(error);

  sendJSON(response, status, {
    success: false,
    error: status === 503
      ? "Authentication service is temporarily unavailable."
      : "Invalid or expired session.",
    code: status === 503
      ? "AUTHENTICATION_UNAVAILABLE"
      : "UNAUTHENTICATED"
  });
}

export function createProjectRoutes(options = {}) {
  const projectStore = options.projectStore;

  const securityContextAuthenticator =
    options.securityContextAuthenticator;

  const projectAuthorization =
    options.projectAuthorization;

  const apiKeys = options.apiKeys;
  const contractStore = options.contractStore;

  if (
    !projectStore ||
    typeof projectStore.createProject !== "function" ||
    typeof projectStore.listProjectsForMember !== "function" ||
    typeof projectStore.getProject !== "function" ||
    typeof projectStore.updateProjectName !== "function" ||
    typeof projectStore.deleteProject !== "function"
  ) {
    throw new TypeError(
      "A valid project store is required."
    );
  }

  if (
    !securityContextAuthenticator ||
    typeof securityContextAuthenticator.authenticateSession !== "function"
  ) {
    throw new TypeError(
      "A trusted security context authenticator is required."
    );
  }

  if (
    !projectAuthorization ||
    typeof projectAuthorization.requireAccess !== "function"
  ) {
    throw new TypeError(
      "A valid project authorization service is required."
    );
  }

  return async function projectRoutes(request, response) {
    try {
      const url = new URL(
        request.url,
        "http://localhost"
      );

      const method = request.method;

      if (
        url.pathname !== "/api/projects" &&
        !url.pathname.startsWith("/api/projects/")
      ) {
        throw new ProjectRouteError(
          "Project endpoint not found.",
          404,
          "ENDPOINT_NOT_FOUND"
        );
      }

      /*
       * Authenticate every project request.
       */
      const cookie = getSessionCookie(request);

      if (!cookie) {
        throw new ProjectRouteError(
          "Authentication required.",
          401,
          "UNAUTHENTICATED"
        );
      }

      let token;

      try {
        token = decodeURIComponent(
          cookie.slice(cookie.indexOf("=") + 1)
        );

      } catch {
        throw new ProjectRouteError(
          "Invalid authentication cookie.",
          401,
          "UNAUTHENTICATED"
        );
      }

      /*
       * The authenticator validates the session
       * and returns an opaque trusted context.
       */
      let securityContext;

      try {
        securityContext =
          await securityContextAuthenticator.authenticateSession(
            token
          );

      } catch (error) {
        sendAuthenticationError(response, error);
        return;
      }

      /*
       * Derive identity exclusively from the
       * genuine server-created security context.
       */
      const trustedUserId =
        getTrustedUserId(securityContext);

      if (!trustedUserId) {
        throw new ProjectRouteError(
          "Authentication required.",
          401,
          "UNAUTHENTICATED"
        );
      }

      const userId = validateId(
        trustedUserId,
        "user ID"
      );

      /*
       * GET /api/projects
       *
       * Only the authenticated user can list
       * projects belonging to their membership.
       */
      if (
        url.pathname === "/api/projects" &&
        method === "GET"
      ) {
        const projects =
          await projectStore.listProjectsForMember(
            userId
          );

        sendJSON(response, 200, {
          success: true,
          projects
        });

        return;
      }

      /*
       * POST /api/projects
       *
       * Ownership is assigned from the trusted
       * identity, never from the request body.
       */
      if (
        url.pathname === "/api/projects" &&
        method === "POST"
      ) {
        const body = await readJSON(request);

        if (
          Object.keys(body).some(
            key => key !== "name"
          )
        ) {
          throw new ProjectRouteError(
            "Only the project name may be supplied.",
            400,
            "INVALID_PROJECT_FIELDS"
          );
        }

        const project = await projectStore.createProject({
          name: body.name,
          ownerUserId: userId
        });

        sendJSON(response, 201, {
          success: true,
          project
        });

        return;
      }


      /*
       * Project API key management. The service checks the trusted
       * security context and owner permission for every operation.
       */
      const apiKeyMatch = url.pathname.match(
        /^\/api\/projects\/([^/]+)\/api-keys(?:\/([^/]+)(?:\/(usage|rotate))?)?$/
      );
      if (apiKeyMatch) {
        if (!apiKeys) {
          throw new ProjectRouteError("API key management is unavailable.", 503, "API_KEY_SERVICE_UNAVAILABLE");
        }
        const apiProjectId = decodeProjectId(apiKeyMatch[1]);
        const keyId = apiKeyMatch[2] ? decodeProjectId(apiKeyMatch[2]) : null;
        const usageEndpoint = apiKeyMatch[3] === "usage";
        const rotateEndpoint = apiKeyMatch[3] === "rotate";
        if (method === "GET" && usageEndpoint && keyId) {
          const queryNames = [...url.searchParams.keys()];
          if (queryNames.some(name => !["since", "limit"].includes(name)) ||
              new Set(queryNames).size !== queryNames.length) {
            throw new ProjectRouteError("Unsupported or duplicated usage query parameters.", 400, "INVALID_USAGE_QUERY");
          }
          const since = url.searchParams.has("since")
            ? Number(url.searchParams.get("since"))
            : 0;
          if (!Number.isSafeInteger(since) || since < 0) {
            throw new ProjectRouteError("Invalid usage start time.", 400, "INVALID_USAGE_QUERY");
          }
          const rawLimit = url.searchParams.has("limit")
            ? Number(url.searchParams.get("limit"))
            : 100;
          if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 500) {
            throw new ProjectRouteError("Usage limit must be an integer from 1 to 500.", 400, "INVALID_USAGE_QUERY");
          }
          const usage = await apiKeys.usage({
            securityContext, projectId: apiProjectId, keyId, since, limit: rawLimit
          });
          sendJSON(response, 200, { success: true, usage });
          return;
        }
        if (rotateEndpoint && method === "POST" && keyId) {
          const rotated = await apiKeys.rotate({ securityContext, projectId: apiProjectId, keyId });
          sendJSON(response, 200, { success: true, ...rotated });
          return;
        }
        if (rotateEndpoint) throw new ProjectRouteError("API key rotation endpoint not found.", 404, "API_KEY_ROTATION_NOT_FOUND");
        if (usageEndpoint) {
          throw new ProjectRouteError("API key usage endpoint not found.", 404, "API_KEY_USAGE_NOT_FOUND");
        }
        if (method === "GET" && !keyId) {
          const keys = await apiKeys.list({ securityContext, projectId: apiProjectId });
          sendJSON(response, 200, { success: true, keys });
          return;
        }
        if (method === "POST" && !keyId) {
          const body = await readJSON(request);
          if (Object.keys(body).some(key => !["name", "scopes", "expiresAt"].includes(key))) {
            throw new ProjectRouteError("Unsupported API key fields.", 400, "INVALID_API_KEY_FIELDS");
          }
          const created = await apiKeys.create({
            securityContext, projectId: apiProjectId,
            name: body.name, scopes: body.scopes,
            expiresAt: body.expiresAt === undefined ? null : body.expiresAt
          });
          sendJSON(response, 201, { success: true, ...created });
          return;
        }
        if (method === "DELETE" && keyId && !apiKeyMatch[3]) {
          const result = await apiKeys.revoke({ securityContext, projectId: apiProjectId, keyId });
          sendJSON(response, 200, result);
          return;
        }
        throw new ProjectRouteError("API key endpoint not found.", 404, "API_KEY_ENDPOINT_NOT_FOUND");
      }

      const contractMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/contracts(?:\/([^/]+)(?:\/(validate|revisions))?)?$/);
      if (contractMatch) {
        if (!contractStore) throw new ProjectRouteError("Data contract registry is unavailable.", 503, "CONTRACT_REGISTRY_UNAVAILABLE");
        const pid = decodeProjectId(contractMatch[1]);
        const cid = contractMatch[2] ? decodeProjectId(contractMatch[2]) : null;
        const actionPath = contractMatch[3] || null;
        const validatePath = actionPath === "validate";
        const revisionsPath = actionPath === "revisions";
        const write = (method === "POST" && !validatePath && !revisionsPath) || method === "PUT" || method === "DELETE";
        const access = await projectAuthorization.requireAccess({securityContext,projectId:pid,permission:write?PERMISSIONS.PROJECT_UPDATE:PERMISSIONS.PROJECT_READ});
        if(method==="GET"&&!cid){sendJSON(response,200,{success:true,contracts:contractStore.listContracts(pid)});return;}
        if(method==="POST"&&!cid){const body=await readJSON(request);if(Object.keys(body).length!==2||!Object.hasOwn(body,"name")||!Object.hasOwn(body,"schema"))throw new ProjectRouteError("Supply only a contract name and schema.",400,"INVALID_CONTRACT_FIELDS");try{assertJsonDataContractSchema(body.schema)}catch(e){throw new ProjectRouteError(e.message,400,"INVALID_CONTRACT_SCHEMA")}const item=contractStore.createContract({projectId:pid,name:body.name,schema:body.schema,createdBy:access.userId});sendJSON(response,201,{success:true,contract:item});return;}
        if(method==="GET"&&cid&&revisionsPath){const revisions=contractStore.listRevisions(pid,cid);sendJSON(response,200,{success:true,projectId:pid,contractId:cid,revisions});return;}
        if(method==="GET"&&cid&&!actionPath){const item=contractStore.getContract(pid,cid);if(!item)throw new ProjectRouteError("Data contract not found.",404,"CONTRACT_NOT_FOUND");sendJSON(response,200,{success:true,contract:item});return;}
        if(method==="POST"&&cid&&validatePath){const body=await readJSON(request);if(Object.keys(body).length!==1||!Object.hasOwn(body,"data"))throw new ProjectRouteError("Supply only data to validate.",400,"INVALID_CONTRACT_VALIDATION_FIELDS");const item=contractStore.getContract(pid,cid);if(!item||item.status!=="active")throw new ProjectRouteError("Active data contract not found.",404,"CONTRACT_NOT_FOUND");sendJSON(response,200,{success:true,contract:{id:item.id,version:item.version},validation:validateJsonDataContract(body.data,item.schema)});return;}
        if(method==="PUT"&&cid&&!validatePath){const body=await readJSON(request);if(Object.keys(body).length!==2||!Object.hasOwn(body,"schema")||!Object.hasOwn(body,"expectedVersion")||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1)throw new ProjectRouteError("Supply schema and positive expectedVersion.",400,"INVALID_CONTRACT_UPDATE_FIELDS");try{assertJsonDataContractSchema(body.schema)}catch(e){throw new ProjectRouteError(e.message,400,"INVALID_CONTRACT_SCHEMA")}const item=contractStore.updateContract({projectId:pid,contractId:cid,schema:body.schema,expectedVersion:body.expectedVersion,updatedBy:access.userId});sendJSON(response,200,{success:true,contract:item});return;}
        if(method==="DELETE"&&cid&&!validatePath){sendJSON(response,200,{success:true,result:contractStore.archiveContract(pid,cid,access.userId)});return;}
        throw new ProjectRouteError("Data contract endpoint not found.",404,"CONTRACT_ENDPOINT_NOT_FOUND");
      }

      /*
       * Project-specific routes.
       */
      const match = url.pathname.match(
        /^\/api\/projects\/([^/]+)$/
      );

      if (!match) {
        throw new ProjectRouteError(
          "Project endpoint not found.",
          404,
          "ENDPOINT_NOT_FOUND"
        );
      }

      const projectId = decodeProjectId(match[1]);

      /*
       * GET /api/projects/:projectId
       */
      if (method === "GET") {
        await projectAuthorization.requireAccess({
          securityContext,
          projectId,
          permission: PERMISSIONS.PROJECT_READ
        });

        const project =
          await projectStore.getProject(projectId);

        if (!project) {
          throw new ProjectRouteError(
            "Project not found.",
            404,
            "PROJECT_NOT_FOUND"
          );
        }

        sendJSON(response, 200, {
          success: true,
          project
        });

        return;
      }

      /*
       * PATCH /api/projects/:projectId
       */
      if (method === "PATCH") {
        const access =
          await projectAuthorization.requireAccess({
            securityContext,
            projectId,
            permission: PERMISSIONS.PROJECT_UPDATE
          });

        const body = await readJSON(request);

        if (
          Object.keys(body).length !== 1 ||
          !Object.hasOwn(body, "name")
        ) {
          throw new ProjectRouteError(
            "Supply only the new project name.",
            400,
            "INVALID_PROJECT_FIELDS"
          );
        }

        /*
         * The identity passed to the project store
         * comes from the authorization result.
         */
        const project =
          await projectStore.updateProjectName(
            projectId,
            access.userId,
            body.name
          );

        sendJSON(response, 200, {
          success: true,
          project
        });

        return;
      }

      /*
       * DELETE /api/projects/:projectId
       */
      if (method === "DELETE") {
        const access =
          await projectAuthorization.requireAccess({
            securityContext,
            projectId,
            permission: PERMISSIONS.PROJECT_DELETE
          });

        const result =
          await projectStore.deleteProject(
            projectId,
            access.userId
          );

        sendJSON(response, 200, {
          success: true,
          message: "Project deleted successfully.",
          result
        });

        return;
      }

      throw new ProjectRouteError(
        "Method not allowed.",
        405,
        "METHOD_NOT_ALLOWED"
      );

    } catch (error) {
      if (error instanceof ProjectRouteError) {
        sendJSON(response, error.status, {
          success: false,
          error: error.message,
          code: error.code
        });

        return;
      }

      if (
        error.name === "ProjectAuthorizationError"
      ) {
        const status = authorizationStatus(error);

        sendJSON(response, status, {
          success: false,
          error: status === 403
            ? "You do not have permission to access this project."
            : status === 401
              ? "Authentication required."
              : "Project access could not be completed.",
          code: error.code || "PROJECT_ACCESS_DENIED"
        });

        return;
      }

      if (error.name === "DataContractStoreError") {
        const status=error.code==="CONTRACT_NOT_FOUND"?404:error.code==="CONTRACT_VERSION_CONFLICT"||error.code==="CONTRACT_NAME_CONFLICT"||error.code==="CONTRACT_ARCHIVED"?409:error.code.includes("INVALID")?400:500;
        sendJSON(response,status,{success:false,error:status>=500?"The data contract operation could not be completed.":error.message,code:error.code||"DATA_CONTRACT_ERROR"});return;
      }

      if (error.name === "ApiKeyServiceError") {
        const status = Number.isInteger(error.status) ? error.status : 400;
        sendJSON(response, status, {
          success: false,
          error: status >= 500 ? "The API key operation could not be completed." : error.message,
          code: error.code || "API_KEY_ERROR"
        });
        return;
      }

      if (error.name === "ProjectStoreError") {
        const code =
          error.code || "PROJECT_STORE_ERROR";

        const status =
          code.includes("NOT_FOUND") ? 404 :
          code.includes("ACCESS_DENIED") ? 403 :
          code.includes("INVALID") ? 400 :
          500;

        sendJSON(response, status, {
          success: false,
          error: status === 500
            ? "The project operation could not be completed."
            : error.message,
          code
        });

        return;
      }

      sendJSON(response, 500, {
        success: false,
        error: "An internal project error occurred.",
        code: "INTERNAL_PROJECT_ERROR"
      });
    }
  };
}
