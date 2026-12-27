
/*
 * BALABASE RATE LIMITER TESTS
 * Module: Request Rate Limiting Tests
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  BalaBaseRateLimiter
} from "./rate-limiter.js";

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

const limiter = new BalaBaseRateLimiter({
  windowMs: 60000,
  maxRequests: 3
});

test("Create rate limiter", () => {
  assert.ok(limiter instanceof BalaBaseRateLimiter);
});

test("Allow requests within the limit", () => {
  const result = limiter.consume("user-1");

  assert.equal(result.allowed, true);
  assert.equal(result.remaining, 2);
});

test("Count requests correctly", () => {
  limiter.consume("user-2");

  const result = limiter.consume("user-2");

  assert.equal(result.remaining, 1);
});

test("Reject requests exceeding the limit", () => {
  limiter.consume("user-3");
  limiter.consume("user-3");
  limiter.consume("user-3");

  const result = limiter.consume("user-3");

  assert.equal(result.allowed, false);
  assert.equal(result.remaining, 0);
});

test("Return retry information", () => {
  const result = limiter.consume("user-3");

  assert.ok(result.retryAfterMs > 0);
});

test("Keep different keys independent", () => {
  const result = limiter.consume("user-independent");

  assert.equal(result.allowed, true);
});

test("Reset an individual key", () => {
  limiter.consume("user-reset");

  assert.equal(limiter.reset("user-reset"), true);
  assert.equal(limiter.consume("user-reset").allowed, true);
});

test("Clear all rate-limit entries", () => {
  limiter.consume("user-clear");

  limiter.clear();

  assert.equal(limiter.size, 0);
});

test("Reject invalid keys", () => {
  assert.throws(
    () => limiter.consume(""),
    TypeError
  );
});

test("Reject invalid configuration", () => {
  assert.throws(
    () => new BalaBaseRateLimiter({
      maxRequests: 0
    }),
    TypeError
  );
});

test("Reject invalid rate-limit options", () => {
  assert.throws(
    () => limiter.consume("user-invalid", {
      maxRequests: 0
    }),
    TypeError
  );
});

console.log("\nBALABASE RATE LIMITER TEST RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL RATE LIMITER TESTS PASSED");
}
