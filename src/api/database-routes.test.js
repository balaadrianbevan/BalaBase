
/*
 * BALABASE DATABASE API ROUTE TESTS
 * Module: Database HTTP Endpoints
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  createDatabaseRoutes
} from "./database-routes.js";

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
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

function createMockDatabase() {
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
    }
  };
}

function createMockSessionManager() {
  return {
    async validateSession(token) {
      if (token !== "valid-test-session-token") {
        return null;
      }

      return {
        userId: "user-1"
      };
    }
  };
}

function createRequest(path, method = "GET", body = null) {
  const request = {
    url: path,
    method,
    headers: {
      cookie: "balabase_session=valid-test-session-token",
      "content-type": "application/json"
    },
    async *[Symbol.asyncIterator]() {
      if (body !== null) {
        yield Buffer.from(JSON.stringify(body));
      }
    }
  };

  return request;
}

const handler = createDatabaseRoutes({
  database: createMockDatabase(),
  sessionManager: createMockSessionManager()
});

test("Create database route handler", () => {
  assert.equal(typeof handler, "function");
});

test("Reject missing database", () => {
  assert.throws(
    () => createDatabaseRoutes({
      sessionManager: createMockSessionManager()
    }),
    TypeError
  );
});

test("Reject missing session manager", () => {
  assert.throws(
    () => createDatabaseRoutes({
      database: createMockDatabase()
    }),
    TypeError
  );
});

test("Reject missing authentication cookie", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections"
  );

  request.headers.cookie = "";

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 401);
  assert.equal(response.body.code, "UNAUTHENTICATED");
});

test("Reject invalid session", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections"
  );

  request.headers.cookie =
    "balabase_session=invalid-test-session-token";

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 401);
});

test("Reject unknown database endpoint", async () => {
  const request = createRequest("/api/database/unknown");

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 404);
});

test("List collections", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.collections.length, 1);
});

test("Create collection", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections",
    "POST",
    {
      name: "customers",
      fields: [
        { name: "name", type: "text" }
      ]
    }
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.success, true);
});

test("Get collection", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.collection.id, "collection-1");
});

test("Delete collection", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1",
    "DELETE"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
});

test("List records", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1/records"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.records.length, 1);
});

test("Create record", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1/records",
    "POST",
    {
      name: "Bala"
    }
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.record.data.name, "Bala");
});

test("Get record", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1/records/record-1"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.record.id, "record-1");
});

test("Update record", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1/records/record-1",
    "PATCH",
    {
      name: "Updated Bala"
    }
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.record.name, "Updated Bala");
});

test("Delete record", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/collection-1/records/record-1",
    "DELETE"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
});

test("Reject unsupported content type", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections",
    "POST",
    { name: "test" }
  );

  request.headers["content-type"] = "text/plain";

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 415);
});

test("Reject invalid JSON", async () => {
  const request = {
    ...createRequest(
      "/api/database/projects/project-1/collections",
      "POST"
    ),
    async *[Symbol.asyncIterator]() {
      yield Buffer.from("{invalid-json");
    }
  };

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.code, "INVALID_JSON");
});

test("Reject invalid collection identifier", async () => {
  const request = createRequest(
    "/api/database/projects/project-1/collections/%20"
  );

  const response = createMockResponse();

  await handler(request, response);

  assert.equal(response.statusCode, 400);
});

console.log("\nBALABASE DATABASE API TEST RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL DATABASE API TESTS PASSED");
}
