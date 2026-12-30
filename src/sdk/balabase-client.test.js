import assert from "node:assert/strict";
import { BalaBaseApiError, BalaBaseClient } from "./balabase-client.js";

const apiKey = "bb_live_" + "a".repeat(43);
const requests = [];
const fetchImpl = async (url, options) => {
  requests.push({ url, options });
  return new Response(JSON.stringify({ success: true, data: [] }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
};

assert.throws(() => new BalaBaseClient({ baseUrl: "http://example.com", apiKey, fetchImpl }), TypeError);
assert.throws(() => new BalaBaseClient({ baseUrl: "https://example.com", apiKey: "bad", fetchImpl }), TypeError);
assert.throws(() => new BalaBaseClient({ baseUrl: "https://user:pass@example.com", apiKey, fetchImpl }), TypeError);

const client = new BalaBaseClient({
  baseUrl: "https://api.balabase.example/",
  apiKey,
  fetchImpl
});

await client.database.listCollections("project/one");
assert.equal(requests[0].url, "https://api.balabase.example/api/database/projects/project%2Fone/collections");
assert.equal(requests[0].options.headers.get("authorization"), `Bearer ${apiKey}`);

await client.database.createRecord("p1", "customers", { name: "Ada" });
assert.equal(requests[1].options.method, "POST");
assert.equal(requests[1].options.headers.get("content-type"), "application/json");
assert.deepEqual(JSON.parse(requests[1].options.body), { name: "Ada" });

await client.storage.uploadFile("p1", "report.txt", "hello", "text/plain");
assert.equal(requests[2].options.headers.get("x-file-name"), "report.txt");
assert.equal(requests[2].options.body, "hello");

await assert.rejects(
  () => client.request("//attacker.example/path"),
  TypeError
);

const failedClient = new BalaBaseClient({
  baseUrl: "https://api.balabase.example",
  apiKey,
  fetchImpl: async () => new Response(JSON.stringify({
    success: false, error: "Scope denied", code: "INVALID_API_KEY"
  }), { status: 401, headers: { "content-type": "application/json" } })
});
await assert.rejects(
  () => failedClient.database.listCollections("p1"),
  error => error instanceof BalaBaseApiError &&
    error.status === 401 && error.code === "INVALID_API_KEY"
);

console.log("BalaBase JavaScript SDK tests passed.");
