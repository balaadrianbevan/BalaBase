
/*
 * BALABASE QUERY ENGINE
 * Created: 15 December 2026
 * Copyright (c) 2026 BALABASE
 *
 * Handles searching, filtering, sorting and limiting records.
 */

const ALLOWED_OPERATORS = [
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "contains",
  "startsWith",
  "in"
];

const RESERVED_FIELDS = [
  "__proto__",
  "prototype",
  "constructor"
];

function validateField(field) {
  if (
    typeof field !== "string" ||
    !field.trim() ||
    RESERVED_FIELDS.includes(field)
  ) {
    throw new Error("Invalid query field.");
  }
}

function getFieldValue(record, field) {
  validateField(field);

  const data = record.data &&
    typeof record.data === "object"
      ? record.data
      : record;

  return data[field];
}

// FILTERING

function matchesFilter(record, filter) {
  if (!filter || typeof filter !== "object") {
    throw new Error("Invalid filter.");
  }

  const { field, operator, value } = filter;

  validateField(field);

  if (!ALLOWED_OPERATORS.includes(operator)) {
    throw new Error("Unsupported filter operator.");
  }

  const actual = getFieldValue(record, field);

  switch (operator) {
    case "equals":
      return actual === value;

    case "notEquals":
      return actual !== value;

    case "greaterThan":
      return actual > value;

    case "greaterThanOrEqual":
      return actual >= value;

    case "lessThan":
      return actual < value;

    case "lessThanOrEqual":
      return actual <= value;

    case "contains":
      return typeof actual === "string" &&
        typeof value === "string" &&
        actual.toLowerCase().includes(value.toLowerCase());

    case "startsWith":
      return typeof actual === "string" &&
        typeof value === "string" &&
        actual.toLowerCase().startsWith(value.toLowerCase());

    case "in":
      return Array.isArray(value) &&
        value.includes(actual);

    default:
      return false;
  }
}

// SEARCHING

export function searchRecords(records, searchTerm) {
  if (!Array.isArray(records)) {
    throw new Error("Records must be an array.");
  }

  if (
    typeof searchTerm !== "string" ||
    !searchTerm.trim()
  ) {
    return records;
  }

  const term = searchTerm.toLowerCase();

  return records.filter(record => {
    const data = record.data &&
      typeof record.data === "object"
        ? record.data
        : record;

    return Object.values(data).some(value =>
      typeof value === "string" &&
      value.toLowerCase().includes(term)
    );
  });
}

// FILTERING

export function filterRecords(records, filters = []) {
  if (!Array.isArray(records)) {
    throw new Error("Records must be an array.");
  }

  if (!Array.isArray(filters)) {
    throw new Error("Filters must be an array.");
  }

  return records.filter(record =>
    filters.every(filter =>
      matchesFilter(record, filter)
    )
  );
}

// SORTING

export function sortRecords(
  records,
  sort = {}
) {
  if (!Array.isArray(records)) {
    throw new Error("Records must be an array.");
  }

  if (!sort.field) {
    return records;
  }

  validateField(sort.field);

  const direction = sort.direction || "asc";

  if (!["asc", "desc"].includes(direction)) {
    throw new Error("Invalid sorting direction.");
  }

  const multiplier = direction === "asc" ? 1 : -1;

  return [...records].sort((a, b) => {
    const first = getFieldValue(a, sort.field);
    const second = getFieldValue(b, sort.field);

    if (first == null && second == null) return 0;
    if (first == null) return 1 * multiplier;
    if (second == null) return -1 * multiplier;

    if (
      typeof first === "string" &&
      typeof second === "string"
    ) {
      return first.localeCompare(
        second,
        undefined,
        { numeric: true, sensitivity: "base" }
      ) * multiplier;
    }

    if (first < second) return -1 * multiplier;
    if (first > second) return 1 * multiplier;

    return 0;
  });
}

// LIMITING

export function limitRecords(records, limit) {
  if (!Array.isArray(records)) {
    throw new Error("Records must be an array.");
  }

  if (limit === undefined || limit === null) {
    return records;
  }

  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    throw new Error("Limit must be between 1 and 1000.");
  }

  return records.slice(0, limit);
}

// COMPLETE QUERY PROCESSOR

export function executeQuery(records, query = {}) {
  if (!Array.isArray(records)) {
    throw new Error("Records must be an array.");
  }

  if (!query || typeof query !== "object" || Array.isArray(query)) {
    throw new Error("Invalid query request.");
  }

  const allowedKeys = [
    "search",
    "filters",
    "sort",
    "limit"
  ];

  for (const key of Object.keys(query)) {
    if (!allowedKeys.includes(key)) {
      throw new Error(`Unsupported query option: ${key}`);
    }
  }

  let results = [...records];

  if (query.search !== undefined) {
    results = searchRecords(results, query.search);
  }

  if (query.filters !== undefined) {
    results = filterRecords(results, query.filters);
  }

  if (query.sort !== undefined) {
    results = sortRecords(results, query.sort);
  }

  if (query.limit !== undefined) {
    results = limitRecords(results, query.limit);
  }

  return results;
}
