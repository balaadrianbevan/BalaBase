/*
 * BALABASE STAGE 17 AUDIT CHAIN VERIFIER TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationAuditIntegrity
} from "../../src/storage/stage-17-authorization-audit-integrity.js";

import {
  Stage17AuthorizationAuditChainVerifier
} from "../../src/storage/stage-17-authorization-audit-chain-verifier.js";

test("verifier accepts a valid audit chain", async () => {
  const records = [];

  const integrity = new Stage17AuthorizationAuditIntegrity({
    auditStore: {
      append: async record => records.push(record)
    }
  });

  await integrity.append({
    eventType: "approved",
    authorizationId: "auth-1",
    timestamp: 1000
  });

  await integrity.append({
    eventType: "consumed",
    authorizationId: "auth-1",
    timestamp: 2000
  });

  const verifier = new Stage17AuthorizationAuditChainVerifier();
  const result = verifier.verify(records);

  assert.equal(result.valid, true);
  assert.equal(result.verifiedRecords, 2);
});

test("verifier rejects altered audit records", async () => {
  const records = [];

  const integrity = new Stage17AuthorizationAuditIntegrity({
    auditStore: {
      append: async record => records.push(record)
    }
  });

  await integrity.append({
    eventType: "approved",
    authorizationId: "auth-1",
    timestamp: 1000
  });

  const altered = [{
    ...records[0],
    eventType: "revoked"
  }];

  const verifier = new Stage17AuthorizationAuditChainVerifier();
  const result = verifier.verify(altered);

  assert.equal(result.valid, false);
  assert.equal(result.reason, "HASH_MISMATCH");
});

test("verifier rejects missing sequence numbers", () => {
  const verifier = new Stage17AuthorizationAuditChainVerifier();

  const result = verifier.verify([{
    sequence: 2,
    previousHash: "0".repeat(64),
    eventType: "approved",
    authorizationId: null,
    principalId: null,
    projectId: null,
    resourceId: null,
    operatorReference: null,
    timestamp: 1000,
    hash: "0".repeat(64)
  }]);

  assert.equal(result.valid, false);
  assert.equal(result.reason, "CHAIN_LINK_MISMATCH");
});

test("verifier accepts an empty audit chain", () => {
  const verifier = new Stage17AuthorizationAuditChainVerifier();
  const result = verifier.verify([]);

  assert.equal(result.valid, true);
  assert.equal(result.verifiedRecords, 0);
});
