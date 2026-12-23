/*
 * BALABASE STAGE 17 AUDIT INTEGRITY TESTS
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17AuthorizationAuditIntegrity
} from "../../src/storage/stage-17-authorization-audit-integrity.js";

test("audit records contain sequential hash-linked entries", async () => {
  const records = [];

  const integrity =
    new Stage17AuthorizationAuditIntegrity({
      auditStore: {
        append: async record => {
          records.push(record);
        }
      }
    });

  const first = await integrity.append({
    eventType: "approved",
    authorizationId: "auth-1"
  });

  const second = await integrity.append({
    eventType: "consumed",
    authorizationId: "auth-1"
  });

  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);
  assert.equal(second.previousHash, first.hash);
  assert.equal(first.hash.length, 64);
  assert.equal(second.hash.length, 64);
  assert.equal(records.length, 2);
});

test("audit state advances only after successful persistence", async () => {
  const integrity =
    new Stage17AuthorizationAuditIntegrity({
      auditStore: {
        append: async () => {
          throw new Error("Storage unavailable");
        }
      }
    });

  await assert.rejects(
    integrity.append({
      eventType: "approved"
    }),
    /Storage unavailable/
  );

  assert.equal(integrity.getState().sequence, 0);
});

test("audit entries are serialized", async () => {
  const records = [];

  const integrity =
    new Stage17AuthorizationAuditIntegrity({
      auditStore: {
        append: async record => {
          await Promise.resolve();
          records.push(record);
        }
      }
    });

  await Promise.all([
    integrity.append({ eventType: "approved" }),
    integrity.append({ eventType: "consumed" }),
    integrity.append({ eventType: "revoked" })
  ]);

  assert.deepEqual(
    records.map(record => record.sequence),
    [1, 2, 3]
  );
});
