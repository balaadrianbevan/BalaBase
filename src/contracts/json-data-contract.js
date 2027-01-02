/*
 * BALABASE JSON DATA CONTRACT ENGINE
 * Deterministic, dependency-free validation for API and database payloads.
 * FOR THE GLORY OF YAHUAH
 */

const TYPES = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
const KEYWORDS = new Set([
  "$schema", "$id", "title", "description", "type", "properties",
  "required", "additionalProperties", "items", "enum", "const",
  "minimum", "maximum", "minLength", "maxLength", "minItems",
  "maxItems", "uniqueItems"
]);
const DEFAULT_MAX_DEPTH = 32;
const DEFAULT_MAX_ISSUES = 100;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function escapePointer(value) {
  return String(value).replace(/~/g, "~0").replace(/\//g, "~1");
}

function canonicalJSON(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJSON).join(",") + "]";
  if (isPlainObject(value)) {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJSON(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function assertBoundedInteger(value, keyword, minimum = 0, maximum = 1000000) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(`Contract keyword ${keyword} must be an integer from ${minimum} to ${maximum}.`);
  }
}

function validateSchema(schema, depth = 0, ancestors = new Set()) {
  if (!isPlainObject(schema)) throw new TypeError("Every contract schema must be a plain object.");
  if (depth > DEFAULT_MAX_DEPTH) throw new TypeError("Contract schema exceeds the maximum nesting depth.");
  if (ancestors.has(schema)) throw new TypeError("Contract schemas cannot contain circular references.");
  ancestors.add(schema);

  for (const key of Object.keys(schema)) {
    if (!KEYWORDS.has(key)) throw new TypeError(`Unsupported contract keyword: ${key}`);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (types.length === 0 || types.some(type => !TYPES.has(type)) || new Set(types).size !== types.length) {
      throw new TypeError("Contract type must contain supported, unique JSON types.");
    }
  }
  if (schema.required !== undefined &&
      (!Array.isArray(schema.required) || schema.required.length > 200 ||
       schema.required.some(key => typeof key !== "string" || !key || key.length > 128) ||
       new Set(schema.required).size !== schema.required.length)) {
    throw new TypeError("Contract required must contain unique property names.");
  }
  if (schema.properties !== undefined) {
    if (!isPlainObject(schema.properties) || Object.keys(schema.properties).length > 200) {
      throw new TypeError("Contract properties must be an object with at most 200 entries.");
    }
    for (const child of Object.values(schema.properties)) validateSchema(child, depth + 1, ancestors);
  }
  if (schema.additionalProperties !== undefined &&
      typeof schema.additionalProperties !== "boolean" && !isPlainObject(schema.additionalProperties)) {
    throw new TypeError("Contract additionalProperties must be a boolean or schema.");
  }
  if (isPlainObject(schema.additionalProperties)) validateSchema(schema.additionalProperties, depth + 1, ancestors);
  if (schema.items !== undefined) validateSchema(schema.items, depth + 1, ancestors);
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || schema.enum.length === 0 || schema.enum.length > 200)) {
    throw new TypeError("Contract enum must contain between 1 and 200 values.");
  }
  for (const [key, min, max] of [
    ["minLength", 0, 1000000], ["maxLength", 0, 1000000],
    ["minItems", 0, 1000000], ["maxItems", 0, 1000000]
  ]) if (schema[key] !== undefined) assertBoundedInteger(schema[key], key, min, max);
  for (const key of ["minimum", "maximum"]) {
    if (schema[key] !== undefined && (typeof schema[key] !== "number" || !Number.isFinite(schema[key]))) {
      throw new TypeError(`Contract keyword ${key} must be a finite number.`);
    }
  }
  for (const [minKey, maxKey] of [["minLength", "maxLength"], ["minItems", "maxItems"]]) {
    if (schema[minKey] !== undefined && schema[maxKey] !== undefined && schema[minKey] > schema[maxKey]) {
      throw new TypeError(`Contract ${minKey} cannot exceed ${maxKey}.`);
    }
  }
  if (schema.minimum !== undefined && schema.maximum !== undefined && schema.minimum > schema.maximum) {
    throw new TypeError("Contract minimum cannot exceed maximum.");
  }
  if (schema.uniqueItems !== undefined && typeof schema.uniqueItems !== "boolean") {
    throw new TypeError("Contract uniqueItems must be a boolean.");
  }
  ancestors.delete(schema);
}

export function assertJsonDataContractSchema(schema) { validateSchema(schema); return true; }

function matchesType(value, type) {
  switch (type) {
    case "null": return value === null;
    case "object": return isPlainObject(value);
    case "array": return Array.isArray(value);
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return Number.isSafeInteger(value);
    case "boolean": return typeof value === "boolean";
    default: return false;
  }
}

/**
 * Validate a JSON-compatible value against BalaBase's deliberately bounded
 * contract subset. Invalid schemas throw; invalid data returns structured issues.
 */
export function validateJsonDataContract(value, schema, options = {}) {
  validateSchema(schema);
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxIssues = options.maxIssues ?? DEFAULT_MAX_ISSUES;
  assertBoundedInteger(maxDepth, "maxDepth", 1, DEFAULT_MAX_DEPTH);
  assertBoundedInteger(maxIssues, "maxIssues", 1, 1000);

  const errors = [];
  let truncated = false;
  const ancestors = new Set();

  function issue(path, keyword, message) {
    if (errors.length >= maxIssues) { truncated = true; return; }
    errors.push(Object.freeze({ path, keyword, message }));
  }

  function visit(data, contract, path, depth) {
    if (depth > maxDepth) {
      issue(path, "maxDepth", "Value exceeds the maximum validation depth.");
      return;
    }
    if (data && typeof data === "object") {
      if (ancestors.has(data)) {
        issue(path, "type", "Circular values are not valid JSON data.");
        return;
      }
      if (!Array.isArray(data) && !isPlainObject(data)) {
        issue(path, "type", "Only plain objects and arrays are valid JSON containers.");
        return;
      }
      ancestors.add(data);
    }

    try {
      if (contract.type !== undefined) {
        const types = Array.isArray(contract.type) ? contract.type : [contract.type];
        if (!types.some(type => matchesType(data, type))) {
          issue(path, "type", `Expected ${types.join(" or ")}.`);
          return;
        }
      }
      if (Object.hasOwn(contract, "const") && canonicalJSON(data) !== canonicalJSON(contract.const)) {
        issue(path, "const", "Value does not match the required constant.");
      }
      if (contract.enum && !contract.enum.some(entry => canonicalJSON(data) === canonicalJSON(entry))) {
        issue(path, "enum", "Value is not one of the permitted values.");
      }
      if (typeof data === "number" && Number.isFinite(data)) {
        if (contract.minimum !== undefined && data < contract.minimum) issue(path, "minimum", `Value must be at least ${contract.minimum}.`);
        if (contract.maximum !== undefined && data > contract.maximum) issue(path, "maximum", `Value must be at most ${contract.maximum}.`);
      }
      if (typeof data === "string") {
        if (contract.minLength !== undefined && data.length < contract.minLength) issue(path, "minLength", `String must contain at least ${contract.minLength} characters.`);
        if (contract.maxLength !== undefined && data.length > contract.maxLength) issue(path, "maxLength", `String must contain at most ${contract.maxLength} characters.`);
      }
      if (Array.isArray(data)) {
        if (contract.minItems !== undefined && data.length < contract.minItems) issue(path, "minItems", `Array must contain at least ${contract.minItems} items.`);
        if (contract.maxItems !== undefined && data.length > contract.maxItems) issue(path, "maxItems", `Array must contain at most ${contract.maxItems} items.`);
        if (contract.uniqueItems) {
          const seen = new Set();
          for (let index = 0; index < data.length; index++) {
            const key = canonicalJSON(data[index]);
            if (seen.has(key)) issue(`${path}/${index}`, "uniqueItems", "Array items must be unique.");
            seen.add(key);
          }
        }
        if (contract.items) data.forEach((item, index) => visit(item, contract.items, `${path}/${index}`, depth + 1));
      }
      if (isPlainObject(data)) {
        for (const key of contract.required || []) {
          if (!Object.hasOwn(data, key)) issue(path, "required", `Missing required property: ${key}.`);
        }
        const properties = contract.properties || {};
        for (const [key, child] of Object.entries(data)) {
          const childPath = `${path}/${escapePointer(key)}`;
          if (Object.hasOwn(properties, key)) visit(child, properties[key], childPath, depth + 1);
          else if (contract.additionalProperties === false) issue(childPath, "additionalProperties", "Additional property is not allowed.");
          else if (isPlainObject(contract.additionalProperties)) visit(child, contract.additionalProperties, childPath, depth + 1);
        }
      }
    } finally {
      if (data && typeof data === "object") ancestors.delete(data);
    }
  }

  visit(value, schema, "", 0);
  return Object.freeze({
    valid: errors.length === 0 && !truncated,
    errors: Object.freeze(errors),
    truncated
  });
}
