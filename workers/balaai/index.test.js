import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import worker, { handleRequest } from "./index.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const secret = "test-only-shared-secret-with-more-than-32-characters";
const env = { BALABASE_SHARED_SECRET: secret, AI: { async run(model, input) {
  assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
  assert.ok(input.max_tokens <= 2048);
  assert.deepEqual(input.chat_template_kwargs, { enable_thinking: false });
  return { response: "A model-generated test answer." };
}}};
const auth = { authorization: "Bearer " + secret };

test("health endpoint reports availability without exposing configuration", async () => {
  const response = await worker.fetch(new Request("https://ai.example/healthz"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", service: "BalaAI inference gateway" });
});

test("model discovery requires the private service credential", async () => {
  const denied = await handleRequest(new Request("https://ai.example/v1/models"), env);
  assert.equal(denied.status, 401);
  const accepted = await handleRequest(new Request("https://ai.example/v1/models", { headers: auth }), env);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).data[0].id, "balabase-free-chat");
});

test("chat completion calls the bound model and returns OpenAI-compatible output", async () => {
  const response = await handleRequest(new Request("https://ai.example/v1/chat/completions", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: "balabase-free-chat", max_tokens: 9000, messages: [{ role: "user", content: "Explain a database index." }] })
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.choices[0].message.content, "A model-generated test answer.");
  assert.equal(body.model, "balabase-free-chat");
});

test("rejects browser-origin calls, invalid messages, excessive input and streaming", async () => {
  const browser = await handleRequest(new Request("https://ai.example/v1/models", {
    headers: { ...auth, origin: "https://attacker.example" }
  }), env);
  assert.equal(browser.status, 403);
  for (const body of [
    { model: "balabase-free-chat", messages: [] },
    { model: "balabase-free-chat", messages: [{ role: "system", content: "x".repeat(12001) }] },
    { model: "balabase-free-chat", messages: [{ role: "tool", content: "invalid role" }] },
    { model: "balabase-free-chat", messages: [{ role: "user", content: "hello" }], stream: true },
  ]) {
    const response = await handleRequest(new Request("https://ai.example/v1/chat/completions", {
      method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body)
    }), env);
    assert.equal(response.status, 400);
  }
});

test("rejects oversized request bodies before parsing", async () => {
  const response = await handleRequest(new Request("https://ai.example/v1/chat/completions", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: "balabase-free-chat", messages: [{ role: "user", content: "x".repeat(25000) }] })
  }), env);
  assert.equal(response.status, 400);
});

test("returns a sanitized response when the model binding fails", async () => {
  const failing = { ...env, AI: { async run() { throw new Error("private provider details"); } } };
  const response = await handleRequest(new Request("https://ai.example/v1/chat/completions", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: "balabase-free-chat", messages: [{ role: "user", content: "hello" }] })
  }), failing);
  assert.equal(response.status, 503);
  assert.equal(JSON.stringify(await response.json()).includes("private provider details"), false);
});

test("extracts OpenAI-compatible model output when the provider returns choices", async () => {
  const choicesEnv = { ...env, AI: { async run() {
    return { choices: [{ message: { content: "BalaAI model test successful." } }] };
  } } };
  const response = await handleRequest(new Request("https://ai.example/v1/chat/completions", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: "balabase-free-chat", messages: [{ role: "user", content: "Test response parsing." }] })
  }), choicesEnv);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, "BalaAI model test successful.");
});


test("rejects model output beyond the gateway response character limit", async () => {
  const oversized = { ...env, AI: { async run() {
    return { response: "x".repeat(24001) };
  } } };
  const response = await handleRequest(new Request("https://ai.example/v1/chat/completions", {
    method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: "balabase-free-chat", messages: [{ role: "user", content: "hello" }] })
  }), oversized);
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error.type, "server_error");
  assert.equal(JSON.stringify(body).includes("x".repeat(100)), false);
});
