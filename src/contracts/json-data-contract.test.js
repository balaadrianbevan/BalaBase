import test from "node:test";
import assert from "node:assert/strict";
import { validateJsonDataContract } from "./json-data-contract.js";

test("accepts valid nested project payloads", () => {
  const result = validateJsonDataContract(
    { name: "BalaBase", members: [{ id: "u1", role: "owner" }] },
    { type: "object", required: ["name", "members"], additionalProperties: false,
      properties: { name: { type: "string", minLength: 1 }, members: {
        type: "array", minItems: 1, items: { type: "object", required: ["id", "role"],
          properties: { id: { type: "string" }, role: { enum: ["owner", "editor", "viewer"] } } }
      } }
    }
  );
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test("reports missing, unexpected and incorrectly typed properties", () => {
  const result = validateJsonDataContract({ age: "old", extra: true },
    { type: "object", required: ["name", "age"], additionalProperties: false,
      properties: { name: { type: "string" }, age: { type: "integer" } } });
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors.map(error => error.keyword), ["required", "type", "additionalProperties"]);
  assert.equal(result.errors[1].path, "/age");
});

test("escapes JSON Pointer property paths", () => {
  const result = validateJsonDataContract({ "a/b~c": 3 },
    { type: "object", properties: { "a/b~c": { type: "string" } } });
  assert.equal(result.errors[0].path, "/a~1b~0c");
});

test("supports numeric, string and array bounds", () => {
  const result = validateJsonDataContract({ score: 11, label: "x", tags: [] },
    { type: "object", properties: {
      score: { type: "number", maximum: 10 },
      label: { type: "string", minLength: 2 },
      tags: { type: "array", minItems: 1 }
    } });
  assert.deepEqual(result.errors.map(error => error.keyword), ["maximum", "minLength", "minItems"]);
});

test("compares enum and const values independent of object key order", () => {
  assert.equal(validateJsonDataContract({ b: 2, a: 1 }, { const: { a: 1, b: 2 } }).valid, true);
  assert.equal(validateJsonDataContract("active", { enum: ["active", "paused"] }).valid, true);
  assert.equal(validateJsonDataContract("deleted", { enum: ["active", "paused"] }).valid, false);
});

test("rejects duplicate array values using structural equality", () => {
  const result = validateJsonDataContract([{ b: 2, a: 1 }, { a: 1, b: 2 }],
    { type: "array", uniqueItems: true });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].keyword, "uniqueItems");
});

test("caps returned issues and reports truncation", () => {
  const result = validateJsonDataContract({ a: 1, b: 2, c: 3 },
    { type: "object", additionalProperties: false }, { maxIssues: 2 });
  assert.equal(result.errors.length, 2);
  assert.equal(result.truncated, true);
  assert.equal(result.valid, false);
});

test("rejects unsupported and malformed schemas before validating data", () => {
  assert.throws(() => validateJsonDataContract({}, { type: "object", patternProperties: {} }), /Unsupported contract keyword/);
  assert.throws(() => validateJsonDataContract({}, { type: "unknown" }), /supported/);
  assert.throws(() => validateJsonDataContract({}, { minItems: 4, maxItems: 2 }), /cannot exceed/);
});

test("rejects circular schemas and circular input values", () => {
  const schema = { type: "object" };
  schema.properties = { self: schema };
  assert.throws(() => validateJsonDataContract({}, schema), /circular references/);
  const value = {};
  value.self = value;
  const result = validateJsonDataContract(value, { type: "object", properties: { self: { type: "object" } } });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].keyword, "type");
});

test("enforces bounded validation depth and issue limits", () => {
  assert.throws(() => validateJsonDataContract({}, {}, { maxDepth: 33 }), /maxDepth/);
  assert.throws(() => validateJsonDataContract({}, {}, { maxIssues: 0 }), /maxIssues/);
  const nested = { child: { child: { value: true } } };
  const result = validateJsonDataContract(nested,
    { type: "object", properties: { child: { type: "object", properties: { child: {
      type: "object", properties: { value: { type: "boolean" } }
    } } } } }, { maxDepth: 2 });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].keyword, "maxDepth");
});
