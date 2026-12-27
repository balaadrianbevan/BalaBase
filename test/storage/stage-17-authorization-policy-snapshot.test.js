/*
 * BALABASE STAGE 17 POLICY SNAPSHOT TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationPolicySnapshot
} from "../../src/storage/stage-17-authorization-policy-snapshot.js";

import {
  Stage17AuthorizationPolicyEvaluator
} from "../../src/storage/stage-17-authorization-policy-evaluator.js";

test("snapshot creates a verifiable policy", () => {
  const manager = new Stage17AuthorizationPolicySnapshot({
    clock: () => 1000
  });

  const snapshot = manager.create({
    policyId: "policy-1",
    projectId: "project-1",
    permissions: [
      "database:restore",
      "database:read"
    ]
  });

  assert.equal(manager.verify(snapshot), true);
  assert.equal(snapshot.createdAt, 1000);
  assert.equal(snapshot.permissions.length, 2);
});

test("snapshot rejects modified permissions", () => {
  const manager = new Stage17AuthorizationPolicySnapshot({
    clock: () => 1000
  });

  const snapshot = manager.create({
    policyId: "policy-1",
    projectId: "project-1",
    permissions: ["database:restore"]
  });

  const changed = {
    ...snapshot,
    permissions: ["database:delete"]
  };

  assert.equal(manager.verify(changed), false);
});

test("evaluator grants matching project permission", () => {
  const manager = new Stage17AuthorizationPolicySnapshot({
    clock: () => 1000
  });

  const snapshot = manager.create({
    policyId: "policy-1",
    projectId: "project-1",
    permissions: ["database:restore"]
  });

  const evaluator = new Stage17AuthorizationPolicyEvaluator({
    snapshotVerifier: manager
  });

  const result = evaluator.evaluate(snapshot, {
    projectId: "project-1",
    permission: "database:restore"
  });

  assert.equal(result.allowed, true);
});

test("evaluator denies cross-project permission requests", () => {
  const manager = new Stage17AuthorizationPolicySnapshot({
    clock: () => 1000
  });

  const snapshot = manager.create({
    policyId: "policy-1",
    projectId: "project-1",
    permissions: ["database:restore"]
  });

  const evaluator = new Stage17AuthorizationPolicyEvaluator({
    snapshotVerifier: manager
  });

  const result = evaluator.evaluate(snapshot, {
    projectId: "project-2",
    permission: "database:restore"
  });

  assert.equal(result.allowed, false);
  assert.equal(result.reason, "PROJECT_SCOPE_MISMATCH");
});
