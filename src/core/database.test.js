
import assert from "node:assert/strict";

import {
  createCollectionSchema,
  validateRecordData
} from "./schema.js";

import { executeQuery } from "./queries.js";

import { BalaBaseDatabase } from "./database.js";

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

// 1. Schema creation
test("Create a collection schema", () => {
  const schema = createCollectionSchema([
    { name: "name", type: "string", required: true },
    { name: "age", type: "number" }
  ]);

  assert.ok(schema);
  assert.equal(schema.fields.length, 2);
});

// 2. Valid record
test("Accept valid record data", () => {
  const schema = createCollectionSchema([
    { name: "name", type: "string", required: true },
    { name: "age", type: "number" }
  ]);

  const result = validateRecordData(schema, {
    name: "Bala",
    age: 17
  });

  assert.equal(result.valid, true);
});

// 3. Reject missing required field
test("Reject missing required fields", () => {
  const schema = createCollectionSchema([
    { name: "name", type: "string", required: true }
  ]);

  const result = validateRecordData(schema, {});

  assert.equal(result.valid, false);
});

// 4. Search records
test("Search records", () => {
  const records = [
    { name: "Bala" },
    { name: "David" }
  ];

  const result = executeQuery(records, {
    search: "Bala"
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].name, "Bala");
});

// 5. Filter records
test("Filter records", () => {
  const records = [
    { age: 17 },
    { age: 20 }
  ];

  const result = executeQuery(records, {
    filters: [
      { field: "age", operator: "greaterThan", value: 18 }
    ]
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].age, 20);
});

// 6. Sort records
test("Sort records", () => {
  const records = [
    { age: 20 },
    { age: 17 }
  ];

  const result = executeQuery(records, {
    sort: { field: "age", direction: "asc" }
  });

  assert.equal(result[0].age, 17);
});

// 7. Limit records
test("Limit records", () => {
  const records = [
    { id: 1 },
    { id: 2 },
    { id: 3 }
  ];

  const result = executeQuery(records, { limit: 2 });

  assert.equal(result.length, 2);
});

// 8. Database requires storage
test("Database requires a storage adapter", () => {
  assert.throws(() => new BalaBaseDatabase());
});

console.log("\n------------------------------");
console.log("BALABASE DATABASE TEST RESULTS");
console.log("------------------------------");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log("------------------------------");

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL DATABASE TESTS PASSED");
}
