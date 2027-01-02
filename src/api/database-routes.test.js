
/*
 * BALABASE DATABASE API ROUTE TESTS
 * Module: Database HTTP Endpoints and Project Authorization
 * Version: 1.3.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { createDatabaseRoutes } from "./database-routes.js";
import { BalaBaseSecurityContext } from "../security/security-context.js";

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

function createMockResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,

    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = headers;
    },

    end(body) {
      this.body = body ? JSON.parse(body) : null;
    }
  };
}

function createMockDatabase(overrides = {}) {
  return {
    async listCollections() {
      return [{ id: "collection-1", name: "customers" }];
    },

    async createCollection(userId, projectId, details) {
      return {
        id: "collection-1",
        userId,
        projectId,
        ...details
      };
    },

    async getCollection() {
      return {
        id: "collection-1",
        name: "customers"
      };
    },

    async deleteCollection() {
      return true;
    },

    async listRecords() {
      return [{ id: "record-1", name: "Bala" }];
    },

    async createRecord(userId, projectId, collectionId, data) {
      return {
        id: "record-1",
        userId,
        projectId,
        collectionId,
        data
      };
    },

    async getRecord() {
      return {
        id: "record-1",
        name: "Bala"
      };
    },

    async updateRecord(userId, projectId, collectionId, recordId, data) {
      return {
        id: recordId,
        ...data
      };
    },

    async deleteRecord() {
      return true;
    },

    ...overrides
  };
}

function createMockSecurityContextAuthenticator() {
  const sessionManager = {
    async validateSession(token) {
      if (token !== "valid-test-session-token-1234567") {
        return null;
      }

      return {
        userId: "user-1",
        expiresAt: Date.now() + 60 * 60 * 1000
      };
    }
  };

  const securityContext =
    new BalaBaseSecurityContext(sessionManager);

  return Object.freeze({
    async authenticateSession(token) {
      return securityContext.authenticateSession(token);
    }
  });
}

function createMockAuthorization(options = {}) {
  const calls = [];

  return {
    calls,

    async requireAccess(request) {
      calls.push(request);

      if (options.deny) {
        const error = new Error("Access denied.");
        error.name = "ProjectAuthorizationError";
        error.code = options.errorCode || "PERMISSION_DENIED";
        throw error;
      }

      return {
        authorized: true,
        projectId: request.projectId,
        ownerId: "user-1",
        permission: request.permission,
        role: options.role || "owner"
      };
    }
  };
}

function createHandler(options = {}) {
  const database = options.database || createMockDatabase();

  const securityContextAuthenticator =
    options.securityContextAuthenticator ||
    createMockSecurityContextAuthenticator();

  const projectAuthorization =
    options.projectAuthorization || createMockAuthorization();

  return createDatabaseRoutes({
    database,
    securityContextAuthenticator,
    projectAuthorization,
    apiKeys: options.apiKeys,
    dataContractStore: options.dataContractStore
  });
}

function createRequest(path, method = "GET", body = null) {
  return {
    url: path,
    method,

    headers: {
      cookie: "balabase_session=valid-test-session-token-1234567",
      "content-type": "application/json"
    },

    async *[Symbol.asyncIterator]() {
      if (body !== null) {
        yield Buffer.from(JSON.stringify(body));
      }
    }
  };
}

async function send(handler, request) {
  const response = createMockResponse();
  await handler(request, response);
  return response;
}

async function runTests() {
  const handler = createHandler();

  await test("Create database route handler", async () => {
    assert.equal(typeof handler, "function");
  });

  await test("Reject missing database", async () => {
    assert.throws(
      () => createDatabaseRoutes({
        securityContextAuthenticator: createMockSecurityContextAuthenticator(),
        projectAuthorization: createMockAuthorization()
      }),
      TypeError
    );
  });

  await test("Reject missing trusted security-context authenticator", async () => {
    assert.throws(
      () => createDatabaseRoutes({
        database: createMockDatabase(),
        projectAuthorization: createMockAuthorization()
      }),
      TypeError
    );
  });

  await test("Reject missing project authorization", async () => {
    assert.throws(
      () => createDatabaseRoutes({
        database: createMockDatabase(),
        securityContextAuthenticator: createMockSecurityContextAuthenticator()
      }),
      TypeError
    );
  });

  await test("Reject invalid authorization service", async () => {
    assert.throws(
      () => createDatabaseRoutes({
        database: createMockDatabase(),
        securityContextAuthenticator: createMockSecurityContextAuthenticator(),
        projectAuthorization: {}
      }),
      TypeError
    );
  });

  await test("Reject missing authentication cookie", async () => {
    const request = createRequest(
      "/api/database/projects/project-1/collections"
    );

    request.headers.cookie = "";

    const response = await send(handler, request);

    assert.equal(response.statusCode, 401);
  });

  await test("Reject invalid session", async () => {
    const request = createRequest(
      "/api/database/projects/project-1/collections"
    );

    request.headers.cookie =
      "balabase_session=invalid-test-session-token-1234567";

    const response = await send(handler, request);

    assert.equal(response.statusCode, 401);
  });

  await test("Reject unknown database endpoint", async () => {
    const response = await send(
      handler,
      createRequest("/api/database/unknown")
    );

    assert.equal(response.statusCode, 404);
  });

  await test("List collections", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.collections.length, 1);
  });

  await test("Create collection", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections",
        "POST",
        {
          name: "customers",
          fields: [{ name: "name", type: "text" }]
        }
      )
    );

    assert.equal(response.statusCode, 201);
    assert.equal(response.body.success, true);
  });

  await test("Get collection", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.collection.id, "collection-1");
  });

  await test("Delete collection", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1",
        "DELETE"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
  });

  await test("List records", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.ok(Array.isArray(response.body.records));
    assert.equal(response.body.records.length, 1);
  });

  await test("Reject duplicate database list query parameters", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records?limit=10&limit=20"
      )
    );
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.code, "INVALID_QUERY");
  });

  await test("Reject oversized database search text", async () => {
    const search = "x".repeat(257);
    const response = await send(
      handler,
      createRequest(
        `/api/database/projects/project-1/collections/collection-1/records?search=${search}`
      )
    );
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.code, "INVALID_SEARCH");
  });

  await test("Create record", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records",
        "POST",
        { name: "Bala" }
      )
    );

    assert.equal(response.statusCode, 201);
    assert.equal(response.body.record.data.name, "Bala");
  });

  await test("Reject record create when selected data contract validation fails", async () => {
    let databaseCalled = false;
    const contract = { id: "contract-1", projectId: "project-1", status: "active", schema: { type: "object", required: ["email"], properties: { email: { type: "string", minLength: 5 } }, additionalProperties: false } };
    const contractHandler = createHandler({
      database: createMockDatabase({ async createRecord() { databaseCalled = true; return {}; } }),
      dataContractStore: { getContract(projectId, contractId) { return projectId === "project-1" && contractId === "contract-1" ? contract : null; } }
    });
    const response = await send(contractHandler, createRequest("/api/database/projects/project-1/collections/collection-1/records?contractId=contract-1", "POST", { email: "x" }));
    assert.equal(response.statusCode, 422);
    assert.equal(response.body.code, "DATA_CONTRACT_VALIDATION_FAILED");
    assert.equal(databaseCalled, false);
  });

  await test("Accept record create when selected project data contract is satisfied", async () => {
    const contract = { id: "contract-1", projectId: "project-1", status: "active", schema: { type: "object", required: ["email"], properties: { email: { type: "string" } }, additionalProperties: false } };
    const contractHandler = createHandler({
      dataContractStore: { getContract(projectId, contractId) { return projectId === "project-1" && contractId === "contract-1" ? contract : null; } }
    });
    const response = await send(contractHandler, createRequest("/api/database/projects/project-1/collections/collection-1/records?contractId=contract-1", "POST", { email: "person@example.test" }));
    assert.equal(response.statusCode, 201);
    assert.equal(response.body.record.data.email, "person@example.test");
  });

  await test("Reject a data contract belonging to another project", async () => {
    const contractHandler = createHandler({ dataContractStore: { getContract() { return null; } } });
    const response = await send(contractHandler, createRequest("/api/database/projects/project-1/collections/collection-1/records?contractId=foreign-contract", "POST", { email: "person@example.test" }));
    assert.equal(response.statusCode, 404);
    assert.equal(response.body.code, "CONTRACT_NOT_FOUND");
  });

  await test("Reject record update when selected data contract is archived", async () => {
    const contractHandler = createHandler({ dataContractStore: { getContract() { return { status: "archived", schema: { type: "object" } }; } } });
    const response = await send(contractHandler, createRequest("/api/database/projects/project-1/collections/collection-1/records/record-1?contractId=contract-1", "PATCH", { name: "Updated Bala" }));
    assert.equal(response.statusCode, 409);
    assert.equal(response.body.code, "CONTRACT_ARCHIVED");
  });
  await test("Reject malformed data contract identifiers before registry lookup", async () => {
    let lookupCalled = false;
    const contractHandler = createHandler({ dataContractStore: { getContract() { lookupCalled = true; return null; } } });
    const response = await send(contractHandler, createRequest("/api/database/projects/project-1/collections/collection-1/records?contractId=bad%2Fid", "POST", { name: "x" }));
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.code, "INVALID_IDENTIFIER");
    assert.equal(lookupCalled, false);
  });
  await test("Get record", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records/record-1"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.record.id, "record-1");
  });

  await test("Update record", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records/record-1",
        "PATCH",
        { name: "Updated Bala" }
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.record.name, "Updated Bala");
  });

  await test("Delete record", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records/record-1",
        "DELETE"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
  });

  await test("Reject unsupported content type", async () => {
    const request = createRequest(
      "/api/database/projects/project-1/collections",
      "POST",
      { name: "test" }
    );

    request.headers["content-type"] = "text/plain";

    const response = await send(handler, request);

    assert.equal(response.statusCode, 415);
  });

  await test("Reject invalid JSON", async () => {
    const request = {
      ...createRequest(
        "/api/database/projects/project-1/collections",
        "POST"
      ),

      async *[Symbol.asyncIterator]() {
        yield Buffer.from("{invalid-json");
      }
    };

    const response = await send(handler, request);

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.code, "INVALID_JSON");
  });

  await test("Reject invalid collection identifier", async () => {
    const response = await send(
      handler,
      createRequest(
        "/api/database/projects/project-1/collections/%20"
      )
    );

    assert.equal(response.statusCode, 400);
  });

  await test("Reject unauthorized project access", async () => {
    const deniedHandler = createHandler({
      projectAuthorization: createMockAuthorization({
        deny: true
      })
    });

    const response = await send(
      deniedHandler,
      createRequest(
        "/api/database/projects/project-1/collections"
      )
    );

    assert.equal(response.statusCode, 403);
  });

  await test("Pass opaque trusted security context to authorization service", async () => {
    const authorization = createMockAuthorization();

    const trackingHandler = createHandler({
      projectAuthorization: authorization
    });

    const response = await send(
      trackingHandler,
      createRequest(
        "/api/database/projects/project-1/collections"
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(authorization.calls.length, 1);
    assert.equal(typeof authorization.calls[0].securityContext, "object");
    assert.equal("userId" in authorization.calls[0], false);
    assert.equal(authorization.calls[0].projectId, "project-1");
  });

  await test("Check collection creation permission", async () => {
    const authorization = createMockAuthorization();

    const trackingHandler = createHandler({
      projectAuthorization: authorization
    });

    const response = await send(
      trackingHandler,
      createRequest(
        "/api/database/projects/project-1/collections",
        "POST",
        { name: "customers", fields: [] }
      )
    );

    assert.equal(response.statusCode, 201);
    assert.equal(
      authorization.calls[0].permission,
      "collection:create"
    );
  });

  await test("Check record update permission", async () => {
    const authorization = createMockAuthorization();

    const trackingHandler = createHandler({
      projectAuthorization: authorization
    });

    const response = await send(
      trackingHandler,
      createRequest(
        "/api/database/projects/project-1/collections/collection-1/records/record-1",
        "PATCH",
        { name: "Updated Bala" }
      )
    );

    assert.equal(response.statusCode, 200);
    assert.equal(
      authorization.calls[0].permission,
      "record:update"
    );
  });

  await test("Do not execute database operation after authorization denial", async () => {
    let databaseCalled = false;

    const restrictedDatabase = createMockDatabase({
      async listCollections() {
        databaseCalled = true;
        return [];
      }
    });

    const deniedHandler = createHandler({
      database: restrictedDatabase,
      projectAuthorization: createMockAuthorization({
        deny: true
      })
    });

    const response = await send(
      deniedHandler,
      createRequest(
        "/api/database/projects/project-1/collections"
      )
    );

    assert.equal(response.statusCode, 403);
    assert.equal(databaseCalled, false);
  });

  await test("Return safe error for unexpected database failure", async () => {
    const brokenDatabase = createMockDatabase({
      async listCollections() {
        throw new Error("Private database details");
      }
    });

    const brokenHandler = createHandler({
      database: brokenDatabase
    });

    const response = await send(
      brokenHandler,
      createRequest(
        "/api/database/projects/project-1/collections"
      )
    );

    assert.equal(response.statusCode, 500);
    assert.equal(
      JSON.stringify(response.body).includes(
        "Private database details"
      ),
      false
    );
  });


  await test("Authorize database reads with project-scoped API keys", async () => {
    let verified = null;
    const projectAuthorization = createMockAuthorization();
    projectAuthorization.projectStore = {
      async getProject(projectId) {
        assert.equal(projectId, "project-1");
        return { id: projectId, owner_user_id: "user-1" };
      }
    };
    const apiKeyHandler = createHandler({
      projectAuthorization,
      apiKeys: {
        verify(token, options) {
          verified = { token, ...options };
          return { keyId: "key-1", projectId: options.projectId, scopes: ["database:read"] };
        }
      }
    });
    const request = createRequest("/api/database/projects/project-1/collections");
    request.headers.cookie = "";
    request.headers.authorization = "Bearer bb_live_validtoken";
    const response = await send(apiKeyHandler, request);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(verified, {
      token: "bb_live_validtoken",
      projectId: "project-1",
      requiredScope: "database:read"
    });
  });

  await test("Reject API keys without the required write scope", async () => {
    const projectAuthorization = createMockAuthorization();
    projectAuthorization.projectStore = {
      async getProject(projectId) { return { id: projectId, owner_user_id: "user-1" }; }
    };
    const apiKeyHandler = createHandler({
      projectAuthorization,
      apiKeys: { verify() { return null; } }
    });
    const request = createRequest("/api/database/projects/project-1/collections", "POST", { name: "x" });
    request.headers.cookie = "";
    request.headers.authorization = "Bearer bb_live_readonly";
    const response = await send(apiKeyHandler, request);
    assert.equal(response.statusCode, 401);
    assert.equal(response.body.code, "INVALID_API_KEY");
  });

  await test("Reject API key access when project ownership lookup is unavailable", async () => {
    const apiKeyHandler = createHandler({
      projectAuthorization: createMockAuthorization(),
      apiKeys: { verify() { return { keyId: "key-1", projectId: "project-1", scopes: ["database:read"] }; } }
    });
    const request = createRequest("/api/database/projects/project-1/collections");
    request.headers.cookie = "";
    request.headers.authorization = "Bearer bb_live_validtoken";
    const response = await send(apiKeyHandler, request);
    assert.equal(response.statusCode, 503);
  });

  console.log("\nBALABASE DATABASE API TEST RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    console.error("DATABASE API TESTS FAILED.");
    process.exitCode = 1;
  } else {
    console.log("ALL DATABASE API TESTS PASSED.");
  }
}

await runTests();
