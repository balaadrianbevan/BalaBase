
/*
 * BALABASE DATABASE API WRITE TRANSACTION INTEGRATION
 * Version: 2.1.0
 *
 * Verifies that authorized HTTP database writes
 * use core transactions and denied requests do not
 * begin database write transactions.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SQLiteStorageAdapter
} from "../storage/sqlite-adapter.js";

import {
  BalaBaseDatabase
} from "../core/database.js";

import {
  createDatabaseRoutes
} from "./database-routes.js";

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

function createResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,

    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = headers;
    },

    end(value) {
      this.body = value ? JSON.parse(value) : null;
    }
  };
}

function createRequest(path, method = "GET", body = null) {
  return {
    url: path,
    method,

    headers: {
      cookie: "balabase_session=trusted-test-session",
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

function createAuthenticator() {
  return Object.freeze({
    async authenticateSession(token) {
      if (token !== "trusted-test-session") {
        throw new Error("Invalid session.");
      }

      return Object.freeze({
        sessionReference: "trusted-test-context"
      });
    }
  });
}

function createAuthorization(deny = false) {
  return {
    async requireAccess(request) {
      if (deny) {
        const error = new Error("Access denied.");
        error.name = "ProjectAuthorizationError";
        error.code = "PERMISSION_DENIED";
        throw error;
      }

      return {
        authorized: true,
        projectId: request.projectId,
        ownerId: "api-owner",
        permission: request.permission,
        role: "owner"
      };
    }
  };
}

const directory = mkdtempSync(
  join(tmpdir(), "balabase-api-write-")
);

let storage;

try {
  storage = new SQLiteStorageAdapter({
    databasePath: join(directory, "database.sqlite")
  });

  const database = new BalaBaseDatabase(storage);

  const authenticator = createAuthenticator();

  const allowedHandler = createDatabaseRoutes({
    database,
    securityContextAuthenticator: authenticator,
    projectAuthorization: createAuthorization(false)
  });

  const deniedHandler = createDatabaseRoutes({
    database,
    securityContextAuthenticator: authenticator,
    projectAuthorization: createAuthorization(true)
  });

  await test(
    "Reject unauthorized collection creation before starting a transaction",
    async () => {
      const before = database.getWriteTransactionStats();

      const response = await send(
        deniedHandler,
        createRequest(
          "/api/database/projects/api-project/collections",
          "POST",
          {
            name: "denied_collection",
            fields: []
          }
        )
      );

      const after = database.getWriteTransactionStats();

      assert.equal(response.statusCode, 403);

      assert.equal(
        after.transactionManager.started,
        before.transactionManager.started
      );

      assert.equal(
        after.transactionManager.committed,
        before.transactionManager.committed
      );

      const collections = await database.listCollections(
        "api-owner",
        "api-project"
      );

      assert.equal(collections.length, 0);
    }
  );

  let collectionId;
  let recordId;

  await test(
    "Create collection through an authorized API transaction",
    async () => {
      const response = await send(
        allowedHandler,
        createRequest(
          "/api/database/projects/api-project/collections",
          "POST",
          {
            name: "api_customers",
            fields: [
              {
                name: "name",
                type: "text"
              }
            ]
          }
        )
      );

      assert.equal(response.statusCode, 201);
      assert.equal(response.body.success, true);

      collectionId = response.body.collection.id;

      assert.ok(collectionId);
    }
  );

  await test(
    "Create record through an authorized API transaction",
    async () => {
      const response = await send(
        allowedHandler,
        createRequest(
          `/api/database/projects/api-project/collections/${collectionId}/records`,
          "POST",
          {
            name: "Bala"
          }
        )
      );

      assert.equal(response.statusCode, 201);
      assert.equal(response.body.success, true);

      recordId = response.body.record.id;

      assert.ok(recordId);
    }
  );

  await test(
    "Update record through an authorized API transaction",
    async () => {
      const response = await send(
        allowedHandler,
        createRequest(
          `/api/database/projects/api-project/collections/${collectionId}/records/${recordId}`,
          "PATCH",
          {
            name: "Updated Bala"
          }
        )
      );

      assert.equal(response.statusCode, 200);
      assert.equal(response.body.success, true);

      assert.equal(
        response.body.record.name,
        "Updated Bala"
      );
    }
  );

  await test(
    "Delete record through an authorized API transaction",
    async () => {
      const response = await send(
        allowedHandler,
        createRequest(
          `/api/database/projects/api-project/collections/${collectionId}/records/${recordId}`,
          "DELETE"
        )
      );

      assert.equal(response.statusCode, 200);
      assert.equal(response.body.success, true);
    }
  );

  await test(
    "Delete collection through an authorized API transaction",
    async () => {
      const response = await send(
        allowedHandler,
        createRequest(
          `/api/database/projects/api-project/collections/${collectionId}`,
          "DELETE"
        )
      );

      assert.equal(response.statusCode, 200);
      assert.equal(response.body.success, true);
    }
  );

  await test(
    "Record five committed API write transactions",
    async () => {
      const stats = database.getWriteTransactionStats();

      assert.equal(stats.pending, 0);

      assert.equal(
        stats.transactionManager.pending,
        0
      );

      assert.equal(
        stats.transactionManager.committed,
        5
      );

      assert.equal(
        stats.transactionManager.rolledBack,
        0
      );

      assert.equal(
        stats.transactionManager.started,
        5
      );
      assert.equal(storage.getCommittedWriteWatermark().sequence, 5);
    }
  );

} finally {
  if (storage) {
    storage.close();
  }

  rmSync(directory, {
    recursive: true,
    force: true
  });

  console.log("\nBALABASE API TRANSACTION RESULTS");
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exitCode = 1;
  } else {
    console.log("ALL API TRANSACTION TESTS PASSED.");
  }
}
