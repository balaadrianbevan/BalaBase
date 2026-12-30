import test from "node:test";
import assert from "node:assert/strict";
import { PERMISSIONS } from "../security/permissions.js";
import { RealtimeAuthorizationPolicy } from "./realtime-authorization-policy.js";

test("uses trusted project authorization for subscribe and publish", async () => {
  const calls = [];
  const policy = new RealtimeAuthorizationPolicy({
    async authorize(input) { calls.push(input); return { role: "owner" }; }
  });
  const context = Object.freeze({});
  await policy.authorizeSubscribe({ securityContext: context, projectId: "p1", topic: "orders.created" });
  await policy.authorizePublish({ securityContext: context, projectId: "p1", topic: "orders.created" });
  assert.equal(calls[0].securityContext, context);
  assert.equal(calls[0].permission, PERMISSIONS.REALTIME_SUBSCRIBE);
  assert.equal(calls[1].permission, PERMISSIONS.REALTIME_PUBLISH);
});

test("fails closed on authorization errors and invalid topics", async () => {
  const policy = new RealtimeAuthorizationPolicy({ async authorize() { throw new Error("denied"); } });
  await assert.rejects(policy.authorizeSubscribe({ securityContext: {}, projectId: "p1", topic: "events" }), /not authorized/);
  await assert.rejects(policy.authorizePublish({ securityContext: {}, projectId: "p1", topic: "../private" }), /invalid/);
});
