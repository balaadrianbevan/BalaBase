
/*
 * BALABASE DATABASE TENANT ISOLATION STRESS TESTS
 * Version: 1.0.0
 *
 * Tests concurrent access to separate user
 * collections and verifies tenant isolation.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  createDatabaseStressHarness
} from "./database-stress-test-helpers.js";

const harness = await createDatabaseStressHarness();

try {
  const { adapter, manager } = harness;

  const tenants = [
    {
      userId: "tenant-alpha",
      projectId: "project-alpha",
      marker: "ALPHA"
    },
    {
      userId: "tenant-beta",
      projectId: "project-beta",
      marker: "BETA"
    }
  ];

  const collections = new Map();

  for (const tenant of tenants) {
    const collection = await adapter.createCollection(
      tenant.userId,
      tenant.projectId,
      {
        name: "private_records",
        description: "Tenant isolation test",
        fields: [
          {
            name: "name",
            type: "text"
          },
          {
            name: "sequence",
            type: "number"
          }
        ]
      }
    );

    collections.set(tenant.marker, collection.id);
  }

  const tasks = [];

  for (const tenant of tenants) {
    const collectionId = collections.get(
      tenant.marker
    );

    for (let index = 0; index < 25; index++) {
      tasks.push(
        manager.runTransaction(async () => {
          return adapter.createRecord(
            tenant.userId,
            tenant.projectId,
            collectionId,
            {
              name: `${tenant.marker} private ${index}`,
              sequence: index
            }
          );
        })
      );
    }
  }

  const results = await Promise.all(tasks);

  assert.equal(results.length, 50);

  assert.ok(
    results.every(result => result.success),
    "All tenant writes should complete."
  );

  for (const tenant of tenants) {
    const collectionId = collections.get(
      tenant.marker
    );

    const records = await adapter.listRecords(
      tenant.userId,
      tenant.projectId,
      collectionId
    );

    assert.equal(records.length, 25);

    assert.ok(
      records.every(record =>
        record.name.startsWith(`${tenant.marker} private `)
      ),
      "A tenant must only retrieve its own records."
    );

    const otherTenant = tenants.find(
      item => item.marker !== tenant.marker
    );

    await assert.rejects(
      () => adapter.listRecords(
        tenant.userId,
        tenant.projectId,
        collections.get(otherTenant.marker)
      ),
      /Collection does not exist/
    );
  }

  const stats = manager.getStats();

  assert.equal(stats.pending, 0);
  assert.equal(stats.pendingReads, 0);
  assert.equal(stats.pendingOperations, 0);
  assert.equal(stats.unavailable, false);

  console.log("PASS: 50 concurrent tenant writes");
  console.log("PASS: Tenant Alpha sees only Alpha records");
  console.log("PASS: Tenant Beta sees only Beta records");
  console.log("PASS: Cross-tenant collection access rejected");
} finally {
  harness.close();
}
