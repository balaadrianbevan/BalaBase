import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteDeploymentLifecycleStore } from "./deployment-lifecycle-store.js";
const dir = mkdtempSync(join(tmpdir(), "balabase-deployments-"));
const path = join(dir, "deployments.sqlite");
let store = new SQLiteDeploymentLifecycleStore(path);
try {
  const deployment = store.create({
    id: "deploy-1", projectId: "project-1", appId: "app-1",
    commitSha: "a".repeat(40), environment: "staging",
    manifest: { buildCommand: "npm run build" }, now: 1000
  });
  assert.equal(deployment.status, "queued");
  assert.equal(store.transition("deploy-1", "building", { expectedStatus: "queued", now: 1100 }), true);
  assert.equal(store.transition("deploy-1", "deploying", { expectedStatus: "queued", now: 1200 }), false);
  assert.equal(store.transition("deploy-1", "deploying", { expectedStatus: "building", now: 1300 }), true);
  assert.equal(store.transition("deploy-1", "ready", { expectedStatus: "deploying", now: 1400 }), true);
  assert.equal(store.get("deploy-1").status, "ready");
  assert.throws(
    () => store.transition("deploy-1", "rolling_back", { now: 1399 }),
    { code: "INVALID_DEPLOYMENT_TIME" }
  );
  assert.throws(() => store.transition("deploy-1", "building"), { code: "INVALID_DEPLOYMENT_TRANSITION" });
  assert.equal(store.transition("deploy-1", "rolling_back", { now: 1500 }), true);
  assert.equal(store.transition("deploy-1", "rolled_back", { now: 1600 }), true);
  assert.equal(store.listForProject("project-1").length, 1);
  assert.throws(() => store.create({ projectId: "p", appId: "a", commitSha: "short" }), { code: "INVALID_COMMIT_SHA" });
  assert.throws(() => store.create({ projectId: "p", appId: "a", commitSha: "b".repeat(40), manifest: [] }), { code: "INVALID_DEPLOYMENT_MANIFEST" });
  assert.equal(store.checkConnection(), true);
  assert.equal(store.close(), true);
  assert.equal(store.close(), false);
  assert.equal(store.checkConnection(), false);
  assert.throws(() => store.get("deploy-1"), { code: "STORE_CLOSED" });
  store = new SQLiteDeploymentLifecycleStore(path);
  assert.equal(store.get("deploy-1").status, "rolled_back");
  console.log("BalaBase deployment lifecycle store tests passed.");
} finally {
  try { store.close(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
