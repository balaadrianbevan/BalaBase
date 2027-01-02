import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import worker, { handleRequest } from "./index.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const secret = "test-only-shared-secret-with-more-than-32-characters";
const auth = { authorization: "Bearer " + secret };
const env = { BALABASE_SHARED_SECRET: secret, AI: { async run(model, input) {
  assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
  assert.ok(input.max_tokens <= 2048);
  assert.deepEqual(input.chat_template_kwargs, { enable_thinking: false });
  return { response: "A model-generated test answer." };
}}};

function chatRequest(body, extraHeaders = {}) {
  return new Request("https://ai.example/v1/chat/completions", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body)
  });
}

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

test("non-streaming chat completion calls the bound model and returns compatible output", async () => {
  const response = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    max_tokens: 9000,
    messages: [{ role: "user", content: "Explain a database index." }]
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.choices[0].message.content, "A model-generated test answer.");
  assert.equal(body.model, "balabase-free-chat");
});

test("streaming chat completion forwards Cloudflare SSE events in real time", async () => {
  const frames = [
    'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":" BalaAI"}}]}\n\n',
    "data: [DONE]\n\n"
  ];
  let receivedInput;
  const streamingEnv = {
    ...env,
    AI: { async run(model, input) {
      receivedInput = input;
      return new ReadableStream({
        start(controller) {
          for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame));
          controller.close();
        }
      });
    }}
  };
  const response = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    stream: true,
    messages: [{ role: "user", content: "Say hello." }]
  }), streamingEnv);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  assert.equal(receivedInput.stream, true);
  assert.equal(await response.text(), frames.join(""));
});

test("accepts stream false and rejects non-boolean stream values", async () => {
  const accepted = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    stream: false,
    messages: [{ role: "user", content: "Hello." }]
  }), env);
  assert.equal(accepted.status, 200);
  const rejected = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    stream: "yes",
    messages: [{ role: "user", content: "Hello." }]
  }), env);
  assert.equal(rejected.status, 400);
});

test("rejects browser-origin calls, invalid messages and excessive input", async () => {
  const browser = await handleRequest(new Request("https://ai.example/v1/models", {
    headers: { ...auth, origin: "https://attacker.example" }
  }), env);
  assert.equal(browser.status, 403);
  for (const body of [
    { model: "balabase-free-chat", messages: [] },
    { model: "balabase-free-chat", messages: [{ role: "system", content: "x".repeat(12001) }] },
    { model: "balabase-free-chat", messages: [{ role: "tool", content: "invalid role" }] }
  ]) {
    const response = await handleRequest(chatRequest(body), env);
    assert.equal(response.status, 400);
  }
});

test("rejects oversized request bodies before parsing", async () => {
  const response = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    messages: [{ role: "user", content: "x".repeat(25000) }]
  }), env);
  assert.equal(response.status, 400);
});

test("returns a sanitized response and request identifier when model inference fails", async () => {
  const failing = { ...env, AI: { async run() { throw new Error("private provider details"); } } };
  const response = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    messages: [{ role: "user", content: "hello" }]
  }), failing);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error.code, "AI_INFERENCE_UNAVAILABLE");
  assert.equal(body.error.request_id, response.headers.get("x-request-id"));
  assert.equal(JSON.stringify(body).includes("private provider details"), false);
});

test("rejects streamed output that exceeds the configured response character limit", async () => {
  const oversizedFrame = "data: " + JSON.stringify({
    choices: [{ delta: { content: "x".repeat(24001) } }]
  }) + "\n\n";
  const oversized = {
    ...env,
    AI: { async run() {
      return new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(oversizedFrame));
          controller.close();
        }
      });
    }}
  };
  const response = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    stream: true,
    messages: [{ role: "user", content: "hello" }]
  }), oversized);
  assert.equal(response.status, 200);
  await assert.rejects(() => response.text(), /AI inference stream failed/);
});

test("rejects model output beyond the non-streaming response character limit", async () => {
  const oversized = { ...env, AI: { async run() { return { response: "x".repeat(24001) }; } } };
  const response = await handleRequest(chatRequest({
    model: "balabase-free-chat",
    messages: [{ role: "user", content: "hello" }]
  }), oversized);
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error.type, "server_error");
  assert.equal(JSON.stringify(body).includes("x".repeat(100)), false);
});
