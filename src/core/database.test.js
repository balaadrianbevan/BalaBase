
import assert from "node:assert/strict";

import {
  createCollectionSchema,
  validateRecordData,
  FIELD_TYPES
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

// Use the actual field types declared by schema.js.
const availableTypes = Object.values(FIELD_TYPES);
const textType = availableTypes.find(type =>
  ["text", "string"].includes(String(type).toLowerCase())
) || availableTypes[0];

const numberType = availableTypes.find(type =>
  ["number", "integer", "float"].includes(String(type).toLowerCase())
);

if (!textType || !numberType) {
  throw new Error(
    "Could not identify text and number field types in FIELD_TYPES."
  );
}

function makeSchema() {
  return createCollectionSchema([
    { name: "name", type: textType, required: true },
    { name: "age", type: numberType }
  ]);
}

test("Create a collection schema", () => {
  const schema = makeSchema();

  assert.ok(schema);
  assert.equal(schema.fields.length, 2);
});

test("Accept valid record data", () => {
  const schema = makeSchema();

  const result = validateRecordData(schema, {
    name: "Bala",
    age: 17
  });

  assert.equal(result.valid, true);
});

test("Reject missing required fields", () => {
  const schema = makeSchema();

  const result = validateRecordData(schema, {});

  assert.equal(result.valid, false);
});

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

test("Limit records", () => {
  const records = [
    { id: 1 },
    { id: 2 },
    { id: 3 }
  ];

  const result = executeQuery(records, { limit: 2 });

  assert.equal(result.length, 2);
});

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
