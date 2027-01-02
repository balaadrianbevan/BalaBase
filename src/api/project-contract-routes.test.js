import test from "node:test";
import assert from "node:assert/strict";
import { BalaBaseSecurityContext, getTrustedUserId } from "../security/security-context.js";
import { PERMISSIONS } from "../security/permissions.js";
import { createProjectRoutes } from "./project-routes.js";

const TOKEN = "valid-test-session-token-1234567890";

function response() {
  return {
    statusCode: 0,
    body: null,
    writeHead(status) { this.statusCode = status; },
    end(value) { this.body = value ? JSON.parse(value) : null; }
  };
}

function request(url, method = "GET", body = null) {
  return {
    url, method,
    headers: { cookie: `balabase_session=${TOKEN}`, "content-type": "application/json" },
    async *[Symbol.asyncIterator]() {
      if (body !== null) yield Buffer.from(JSON.stringify(body));
    }
  };
}

function createHandler(contractStore) {
  const projectStore = {
    createProject() {},
    listProjectsForMember() { return []; },
    getProject() { return { id: "p1", owner_user_id: "u1" }; },
    updateProjectName() {},
    deleteProject() {}
  };
  const securityContextAuthenticator = new BalaBaseSecurityContext({
    async validateSession(token) {
      return token === TOKEN ? { userId: "u1", expiresAt: Date.now() + 60_000 } : null;
    }
  });
  const authorizationCalls = [];
  const projectAuthorization = {
    async requireAccess({ securityContext, projectId, permission }) {
      authorizationCalls.push({ userId: getTrustedUserId(securityContext), projectId, permission });
      return { userId: "u1", projectId, permission };
    }
  };
  return {
    authorizationCalls,
    handler: createProjectRoutes({ projectStore, securityContextAuthenticator, projectAuthorization, contractStore })
  };
}

test("lists contract revisions using project read permission", async () => {
  const expected = [
    { version: 1, schema: { type: "object", properties: { name: { type: "string" } } }, changedBy: "u1", createdAt: 1000 },
    { version: 2, schema: { type: "object", properties: { email: { type: "string" } } }, changedBy: "u2", createdAt: 2000 }
  ];
  const { handler, authorizationCalls } = createHandler({
    listContracts() { return []; },
    listRevisions(projectId, contractId) {
      assert.equal(projectId, "p1");
      assert.equal(contractId, "c1");
      return expected;
    }
  });
  const res = response();
  await handler(request("/api/projects/p1/contracts/c1/revisions"), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.revisions, expected);
  assert.equal(authorizationCalls.length, 1);
  assert.equal(authorizationCalls[0].permission, PERMISSIONS.PROJECT_READ);
});

test("returns not found for revisions of an unknown contract", async () => {
  const { handler } = createHandler({
    listRevisions() {
      const error = new Error("Contract not found.");
      error.name = "DataContractStoreError";
      error.code = "CONTRACT_NOT_FOUND";
      throw error;
    }
  });
  const res = response();
  await handler(request("/api/projects/p1/contracts/missing/revisions"), res);
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, "CONTRACT_NOT_FOUND");
});

test("returns conflict when updating an archived contract", async () => {
  const { handler } = createHandler({
    updateContract() {
      const error = new Error("Contract is archived.");
      error.name = "DataContractStoreError";
      error.code = "CONTRACT_ARCHIVED";
      throw error;
    }
  });
  const res = response();
  await handler(request("/api/projects/p1/contracts/c1", "PUT", {
    schema: { type: "object" },
    expectedVersion: 1
  }), res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, "CONTRACT_ARCHIVED");
});
