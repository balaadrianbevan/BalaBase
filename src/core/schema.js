
/*
 * BALABASE DATABASE ENGINE
 * Module: Schema and Record Validation
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export const DATABASE_VERSION = "1.0.0";

export const FIELD_TYPES = Object.freeze([
  "text",
  "number",
  "boolean",
  "date",
  "timestamp",
  "array",
  "object"
]);

const RESERVED_FIELDS = new Set([
  "id",
  "_id",
  "createdAt",
  "updatedAt",
  "createdBy"
]);

const FIELD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

function isPlainObject(value) {
  if (value === null || typeof value !== "object") {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype ||
         prototype === null;
}

function isValidDate(value) {
  if (typeof value !== "string") return false;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(value + "T00:00:00.000Z");

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function isValidTimestamp(value) {
  if (typeof value !== "string") return false;

  const date = new Date(value);

  return !Number.isNaN(date.getTime()) &&
    /^\d{4}-\d{2}-\d{2}T/.test(value);
}

export function createCollectionSchema(fields) {
  if (!Array.isArray(fields)) {
    throw new Error("Fields must be an array.");
  }

  if (fields.length === 0) {
    throw new Error("A collection needs at least one field.");
  }

  if (fields.length > 50) {
    throw new Error("Maximum of 50 fields allowed.");
  }

  const names = new Set();

  const validatedFields = fields.map(field => {
    if (!isPlainObject(field)) {
      throw new Error("Every field must be an object.");
    }

    const {
      name,
      type,
      required = false,
      nullable = false,
      min,
      max,
      minLength,
      maxLength,
      maxItems
    } = field;

    if (
      typeof name !== "string" ||
      !FIELD_NAME_PATTERN.test(name)
    ) {
      throw new Error("Invalid field name: " + name);
    }

    if (RESERVED_FIELDS.has(name)) {
      throw new Error("Reserved field name: " + name);
    }

    if (names.has(name)) {
      throw new Error("Duplicate field name: " + name);
    }

    if (!FIELD_TYPES.includes(type)) {
      throw new Error("Unsupported field type: " + type);
    }

    if (typeof required !== "boolean" ||
        typeof nullable !== "boolean") {
      throw new Error("Required and nullable must be Boolean.");
    }

    names.add(name);

    const result = {
      name,
      type,
      required,
      nullable
    };

    if (type === "number") {
      if (min !== undefined) {
        if (!Number.isFinite(min)) {
          throw new Error("Invalid minimum number.");
        }
        result.min = min;
      }

      if (max !== undefined) {
        if (!Number.isFinite(max)) {
          throw new Error("Invalid maximum number.");
        }
        result.max = max;
      }

      if (min !== undefined && max !== undefined && min > max) {
        throw new Error("Minimum cannot exceed maximum.");
      }
    }

    if (type === "text") {
      if (minLength !== undefined) {
        if (!Number.isInteger(minLength) || minLength < 0) {
          throw new Error("Invalid minimum text length.");
        }
        result.minLength = minLength;
      }

      if (maxLength !== undefined) {
        if (!Number.isInteger(maxLength) || maxLength < 0) {
          throw new Error("Invalid maximum text length.");
        }
        result.maxLength = maxLength;
      }

      if (
        minLength !== undefined &&
        maxLength !== undefined &&
        minLength > maxLength
      ) {
        throw new Error("Minimum text length exceeds maximum.");
      }
    }

    if (type === "array" && maxItems !== undefined) {
      if (!Number.isInteger(maxItems) || maxItems < 0) {
        throw new Error("Invalid maximum array size.");
      }

      result.maxItems = maxItems;
    }

    return result;
  });

  return {
    schemaVersion: 1,
    fields: validatedFields
  };
}

export function validateRecordData(schema, data) {
  const errors = [];

  if (!schema || !Array.isArray(schema.fields)) {
    return {
      valid: false,
      errors: ["Invalid collection schema."]
    };
  }

  if (!isPlainObject(data)) {
    return {
      valid: false,
      errors: ["Record data must be an object."]
    };
  }

  const allowedNames = new Set(
    schema.fields.map(field => field.name)
  );

  for (const key of Object.keys(data)) {
    if (!allowedNames.has(key)) {
      errors.push("Unknown field: " + key);
    }
  }

  for (const field of schema.fields) {
    const value = data[field.name];

    if (value === undefined) {
      if (field.required) {
        errors.push(field.name + " is required.");
      }
      continue;
    }

    if (value === null) {
      if (!field.nullable) {
        errors.push(field.name + " cannot be null.");
      }
      continue;
    }

    switch (field.type) {
      case "text":
        if (typeof value !== "string") {
          errors.push(field.name + " must be text.");
        } else {
          if (
            field.minLength !== undefined &&
            value.length < field.minLength
          ) {
            errors.push(field.name + " is too short.");
          }

          if (
            field.maxLength !== undefined &&
            value.length > field.maxLength
          ) {
            errors.push(field.name + " is too long.");
          }
        }
        break;

      case "number":
        if (typeof value !== "number" ||
            !Number.isFinite(value)) {
          errors.push(field.name + " must be a valid number.");
        } else {
          if (field.min !== undefined && value < field.min) {
            errors.push(field.name + " is below the minimum.");
          }

          if (field.max !== undefined && value > field.max) {
            errors.push(field.name + " exceeds the maximum.");
          }
        }
        break;

      case "boolean":
        if (typeof value !== "boolean") {
          errors.push(field.name + " must be true or false.");
        }
        break;

      case "date":
        if (!isValidDate(value)) {
          errors.push(field.name + " must be YYYY-MM-DD.");
        }
        break;

      case "timestamp":
        if (!isValidTimestamp(value)) {
          errors.push(field.name + " must be a valid timestamp.");
        }
        break;

      case "array":
        if (!Array.isArray(value)) {
          errors.push(field.name + " must be a list.");
        } else if (
          field.maxItems !== undefined &&
          value.length > field.maxItems
        ) {
          errors.push(field.name + " contains too many items.");
        }
        break;

      case "object":
        if (!isPlainObject(value)) {
          errors.push(field.name + " must be an object.");
        }
        break;

      default:
        errors.push("Unsupported field type.");
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}
