
/*
 * BALABASE PROJECT MANAGEMENT API TESTS
 * Module: Project HTTP Endpoints and Authorization
 * Version: 1.0.1
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import { createProjectRoutes } from "./project-routes.js";
import {
  BalaBaseSecurityContext,
  getTrustedUserId
} from "../security/security-context.js";

let passed = 0;
let failed = 0;

function test(name, callback) {
  return Promise.resolve()
    .then(callback)
    .then(() => {
      passed++;
      console.log(`PASS: ${name}`);
    })
    .catch(error => {
      failed++;
      console.error(`FAIL: ${name}`);
      console.error(error);
    });
}

function createResponse() {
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

function createStore() {
  const projects = new Map();

  return {
    projects,

    createProject({ name, ownerUserId }) {
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.trim().length > 100
      ) {
        const error = new Error("Invalid project name.");
        error.name = "ProjectStoreError";
        error.code = "INVALID_PROJECT_NAME";
        throw error;
      }

      const project = {
        id: "project-1",
        name: name.trim(),
        owner_user_id: ownerUserId
      };

      projects.set(project.id, project);
      return project;
    },

    listProjectsForMember(userId) {
      return [...projects.values()].filter(
        project => project.owner_user_id === userId
      );
    },

    getProject(projectId) {
      return projects.get(projectId) || null;
    },

    updateProjectName(projectId, ownerUserId, name) {
      const project = projects.get(projectId);

      if (!project || project.owner_user_id !== ownerUserId) {
        const error = new Error("Access denied.");
        error.name = "ProjectStoreError";
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }

      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.trim().length > 100
      ) {
        const error = new Error("Invalid project name.");
        error.name = "ProjectStoreError";
        error.code = "INVALID_PROJECT_NAME";
        throw error;
      }

      project.name = name.trim();
      return project;
    },

    deleteProject(projectId, ownerUserId) {
      const project = projects.get(projectId);

      if (!project || project.owner_user_id !== ownerUserId) {
        const error = new Error("Access denied.");
        error.name = "ProjectStoreError";
        error.code = "PROJECT_ACCESS_DENIED";
        throw error;
      }

      projects.delete(projectId);

      return {
        success: true,
        projectId
      };
    }
  };
}

function createSessionManager() {
  return {
    async validateSession(token) {
      if (token !== "valid-test-session-token-1234567890") {
        return null;
      }

      return {
        userId: "user-1",
        expiresAt: Date.now() + 60_000
      };
    }
  };
}

function createAuthorization(store, options = {}) {
  const calls = [];

  return {
    calls,

    async requireAccess({
      securityContext,
      projectId,
      permission
    }) {
      const userId = getTrustedUserId(securityContext);
      calls.push({
        userId,
        securityContext,
        projectId,
        permission
      });

      const project = store.getProject(projectId);

      if (!project) {
        const error = new Error("Project not found.");
        error.name = "ProjectAuthorizationError";
        error.code = "PROJECT_NOT_FOUND";
        throw error;
      }

      if (
        options.deny ||
        project.owner_user_id !== userId
      ) {
        const error = new Error("Access denied.");
        error.name = "ProjectAuthorizationError";
        error.code = "PERMISSION_DENIED";
        throw error;
      }

      return {
        authorized: true,
        userId,
        projectId,
        ownerId: project.owner_user_id,
        permission,
        role: "owner"
      };
    }
  };
}

function createRequest(path, method = "GET", body = null) {
  return {
    url: path,
    method,

    headers: {
      cookie: "balabase_session=valid-test-session-token-1234567890",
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
  const response = createResponse();

  await handler(request, response);

  return response;
}

const store = createStore();
const sessionManager = createSessionManager();
const securityContextAuthenticator =
  new BalaBaseSecurityContext(sessionManager);
const authorization = createAuthorization(store);

const handler = createProjectRoutes({
  projectStore: store,
  securityContextAuthenticator,
  projectAuthorization: authorization
});

await test("Create project route handler", () => {
  assert.equal(typeof handler, "function");
});

await test("Reject missing project store", () => {
  assert.throws(
    () => createProjectRoutes({
      securityContextAuthenticator,
      projectAuthorization: authorization
    }),
    TypeError
  );
});

await test("Reject missing trusted security context authenticator", () => {
  assert.throws(
    () => createProjectRoutes({
      projectStore: store,
      projectAuthorization: authorization
    }),
    TypeError
  );
});

await test("Reject missing authorization service", () => {
  assert.throws(
    () => createProjectRoutes({
      projectStore: store,
      securityContextAuthenticator
    }),
    TypeError
  );
});

await test("Reject requests without authentication", async () => {
  const request = createRequest("/api/projects");
  request.headers.cookie = "";

  const response = await send(handler, request);

  assert.equal(response.statusCode, 401);
});

await test("Reject invalid sessions", async () => {
  const request = createRequest("/api/projects");

  request.headers.cookie =
    "balabase_session=invalid";

  const response = await send(handler, request);

  assert.equal(response.statusCode, 401);
});

await test("Create a project", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects",
      "POST",
      {
        name: "BalaBase Test Project"
      }
    )
  );

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.success, true);

  assert.equal(
    response.body.project.name,
    "BalaBase Test Project"
  );

  assert.equal(
    response.body.project.owner_user_id,
    "user-1"
  );
});

await test("Reject extra project creation fields", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects",
      "POST",
      {
        name: "Invalid Project",
        ownerUserId: "another-user"
      }
    )
  );

  assert.equal(response.statusCode, 400);
});

await test("List the authenticated user's projects", async () => {
  const response = await send(
    handler,
    createRequest("/api/projects")
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.projects.length, 1);
});

await test("Retrieve a project", async () => {
  const response = await send(
    handler,
    createRequest("/api/projects/project-1")
  );

  assert.equal(response.statusCode, 200);

  assert.equal(
    response.body.project.id,
    "project-1"
  );
});

await test("Authorize project retrieval", async () => {
  const previousCalls = authorization.calls.length;

  await send(
    handler,
    createRequest("/api/projects/project-1")
  );

  assert.equal(
    authorization.calls.length,
    previousCalls + 1
  );
});

await test("Rename a project", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects/project-1",
      "PATCH",
      {
        name: "BalaBase Updated Project"
      }
    )
  );

  assert.equal(response.statusCode, 200);

  assert.equal(
    response.body.project.name,
    "BalaBase Updated Project"
  );
});

await test("Reject invalid project update fields", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects/project-1",
      "PATCH",
      {
        name: "Another Name",
        owner_user_id: "another-user"
      }
    )
  );

  assert.equal(response.statusCode, 400);
});

await test("Reject unauthorized project access", async () => {
  const deniedHandler = createProjectRoutes({
    projectStore: store,
    securityContextAuthenticator,
    projectAuthorization: createAuthorization(
      store,
      { deny: true }
    )
  });

  const response = await send(
    deniedHandler,
    createRequest("/api/projects/project-1")
  );

  assert.equal(response.statusCode, 403);
});

await test("Reject unsupported HTTP methods", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects/project-1",
      "PUT"
    )
  );

  assert.equal(response.statusCode, 405);
  assert.equal(
    response.body.code,
    "METHOD_NOT_ALLOWED"
  );
});

await test("Reject unknown project endpoints", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects/project-1/unknown"
    )
  );

  assert.equal(response.statusCode, 404);
});

await test("Delete a project", async () => {
  const response = await send(
    handler,
    createRequest(
      "/api/projects/project-1",
      "DELETE"
    )
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);

  assert.equal(
    store.getProject("project-1"),
    null
  );
});

console.log("\nBALABASE PROJECT API TEST RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL PROJECT API TESTS PASSED");
}
