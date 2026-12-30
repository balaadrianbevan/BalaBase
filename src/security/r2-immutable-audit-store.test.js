import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand
} from "@aws-sdk/client-s3";
import { createSecurityAuditAnchorStore } from "./r2-immutable-audit-store.js";

const env = {
  BALABASE_R2_ACCOUNT_ID: "account-test",
  BALABASE_R2_BUCKET: "balabase-audit-test",
  BALABASE_R2_ACCESS_KEY_ID: "test-access-key",
  BALABASE_R2_SECRET_ACCESS_KEY: "test-secret-key"
};
const checkpoint = { sequenceNumber: 7, eventHash: "a".repeat(64) };
const responseBody = value => ({ async transformToString() { return JSON.stringify(value); } });

test("R2 audit store requires all scoped connection settings", async () => {
  await assert.rejects(() => createSecurityAuditAnchorStore({ env: {} }), /BALABASE_R2_ACCOUNT_ID/);
});

test("R2 audit store creates checkpoints conditionally and reads them back", async () => {
  const commands = [];
  const client = { async send(command) {
    commands.push(command);
    if (command instanceof PutObjectCommand) return {};
    if (command instanceof GetObjectCommand) return { Body: responseBody(checkpoint) };
    throw new Error("unexpected command");
  }};
  const store = await createSecurityAuditAnchorStore({ env, client });
  await store.appendImmutableAnchor(checkpoint);
  const read = await store.getImmutableAnchor(7);
  assert.deepEqual(read, checkpoint);
  const put = commands.find(command => command instanceof PutObjectCommand);
  assert.equal(put.input.IfNoneMatch, "*");
  assert.equal(put.input.Key, "security-audit/anchors/00000000000000000007.json");
  assert.equal(commands.some(command => command.input?.Delete), false);
});

test("R2 audit store refuses to overwrite a conflicting checkpoint", async () => {
  const client = { async send(command) {
    if (command instanceof PutObjectCommand) {
      const error = new Error("already exists"); error.name = "PreconditionFailed"; error.$metadata = { httpStatusCode: 412 }; throw error;
    }
    if (command instanceof GetObjectCommand) return { Body: responseBody({ sequenceNumber: 7, eventHash: "b".repeat(64) }) };
    throw new Error("unexpected command");
  }};
  const store = await createSecurityAuditAnchorStore({ env, client });
  await assert.rejects(() => store.appendImmutableAnchor(checkpoint), error => error.code === "IMMUTABLE_CONFLICT");
});

test("R2 audit store lists all pages and reads the highest sequence", async () => {
  let page = 0;
  const client = { async send(command) {
    if (command instanceof ListObjectsV2Command) {
      page += 1;
      return page === 1
        ? { Contents: [{ Key: "security-audit/anchors/00000000000000000007.json" }], IsTruncated: true, NextContinuationToken: "next" }
        : { Contents: [{ Key: "security-audit/anchors/00000000000000000008.json" }], IsTruncated: false };
    }
    if (command instanceof GetObjectCommand) return { Body: responseBody({ sequenceNumber: 8, eventHash: "c".repeat(64) }) };
    throw new Error("unexpected command");
  }};
  const store = await createSecurityAuditAnchorStore({ env, client });
  assert.deepEqual(await store.getLatestImmutableAnchor(), { sequenceNumber: 8, eventHash: "c".repeat(64) });
  assert.equal(page, 2);
});
