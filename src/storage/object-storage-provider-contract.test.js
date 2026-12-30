import test from "node:test";
import assert from "node:assert/strict";
import { normalizeObjectKey, validateObjectStorageProvider } from "./object-storage-provider-contract.js";

function provider() {
  return {
    async putObject() {}, async getObject() {}, async headObject() {},
    async deleteObject() {}, async listObjects() {}
  };
}

test("validates provider methods and normalizes declared capabilities", () => {
  const result = validateObjectStorageProvider(provider(), {
    name: "local-object-store",
    capabilities: { conditionalCreate: true, sha256Checksums: true }
  });
  assert.equal(result.name, "local-object-store");
  assert.equal(result.capabilities.conditionalCreate, true);
  assert.equal(result.capabilities.immutableRetention, false);
  assert.equal(Object.isFrozen(result.capabilities), true);
});

test("rejects missing methods and malformed capabilities", () => {
  assert.throws(() => validateObjectStorageProvider({}), error => error.code === "MISSING_OBJECT_STORAGE_METHODS");
  assert.throws(() => validateObjectStorageProvider(provider(), {
    capabilities: { deleteEverything: true }
  }), /capabilities are invalid/);
});

test("rejects unsafe object keys", () => {
  assert.equal(normalizeObjectKey("projects/p1/files/a.txt"), "projects/p1/files/a.txt");
  for (const key of ["/root", "../secret", "a/../b", "a//b", "a\\b", "a%2f.."]) {
    assert.throws(() => normalizeObjectKey(key), error => error.code === "INVALID_OBJECT_KEY");
  }
});
