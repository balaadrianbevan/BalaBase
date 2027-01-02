import test from "node:test";
import assert from "node:assert/strict";
import {
  createConfiguredOpenAiCompatibleProvider,
  createOpenAiCompatibleProvider
} from "./openai-compatible-provider.js";

function response(payload, options = {}) {
  const body = JSON.stringify(payload);
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    headers: { get: name => name === "content-length" ? String(Buffer.byteLength(body)) : null },
    body: (async function* () { yield Buffer.from(body); })(),
    async text() { return body; }
  };
}

const config = {
  baseUrl: "https://ai.example.test/v1",
  apiKey: "test-secret-token-123",
  model: "model-default"
};

test("sends a bounded chat completion request to the configured endpoint", async () => {
  let call;
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async (url, options) => {
      call = { url, options };
      return response({ model: "model-returned", choices: [{ message: { content: "A useful answer" } }] });
    }
  });
  const result = await provider.generate({
    prompt: "Explain database indexes", maxOutputChars: 3000, signal: new AbortController().signal
  });
  assert.equal(call.url, "https://ai.example.test/v1/chat/completions");
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers.Authorization, "Bearer test-secret-token-123");
  assert.equal(JSON.parse(call.options.body).model, "model-default");
  assert.equal(JSON.parse(call.options.body).max_tokens, 1000);
  assert.equal(result.text, "A useful answer");
  assert.equal(result.model, "model-returned");
});

test("sends system, user and assistant turns as structured chat messages", async () => {
  let sent;
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async (_url, options) => {
      sent = JSON.parse(options.body).messages;
      return response({ choices: [{ message: { content: "Context retained" } }] });
    }
  });
  const messages = [
    { role: "system", content: "You are BalaAI." },
    { role: "user", content: "What is a transaction?" },
    { role: "assistant", content: "A grouped unit of work." },
    { role: "user", content: "Why use one?" }
  ];
  const result = await provider.generate({ messages, maxOutputChars: 100 });
  assert.deepEqual(sent, messages);
  assert.equal(result.text, "Context retained");
});
test("honors a validated per-request model and content-part response", async () => {
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async (_url, options) => {
      assert.equal(JSON.parse(options.body).model, "model-override");
      return response({ choices: [{ message: { content: [{ type: "text", text: "Part one" }, { type: "text", text: " part two" }] } }] });
    }
  });
  const result = await provider.generate({ prompt: "hello", model: "model-override", maxOutputChars: 50 });
  assert.equal(result.text, "Part one part two");
  assert.equal(result.model, "model-override");
});

test("rejects insecure or credential-bearing provider URLs", () => {
  for (const baseUrl of [
    "http://ai.example.test/v1",
    "https://user:pass@ai.example.test/v1",
    "https://ai.example.test/v1?key=secret",
    "https://ai.example.test/v1#fragment"
  ]) {
    assert.throws(() => createOpenAiCompatibleProvider({ ...config, baseUrl, fetchImpl: async () => response({}) }));
  }
  assert.doesNotThrow(() => createOpenAiCompatibleProvider({
    ...config, baseUrl: "http://127.0.0.1:8080/v1", fetchImpl: async () => response({})
  }));
});

test("rejects missing, malformed or oversized configuration", () => {
  assert.throws(() => createOpenAiCompatibleProvider({ ...config, apiKey: "short", fetchImpl: async () => response({}) }));
  assert.throws(() => createOpenAiCompatibleProvider({ ...config, model: "../bad", fetchImpl: async () => response({}) }));
  assert.throws(() => createOpenAiCompatibleProvider({ ...config, baseUrl: "not a url", fetchImpl: async () => response({}) }));
});

test("fails closed for non-success HTTP responses and malformed output", async () => {
  const rejected = createOpenAiCompatibleProvider({
    ...config, fetchImpl: async () => response({}, { ok: false, status: 429 })
  });
  await assert.rejects(rejected.generate({ prompt: "hello", maxOutputChars: 20 }), { code: "AI_PROVIDER_HTTP_ERROR", status: 429 });
  const malformed = createOpenAiCompatibleProvider({
    ...config, fetchImpl: async () => response({ choices: [] })
  });
  await assert.rejects(malformed.generate({ prompt: "hello", maxOutputChars: 20 }), { code: "INVALID_AI_PROVIDER_RESPONSE" });
});

test("rejects oversized response bodies before parsing", async () => {
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => "1048577" },
      body: (async function* () { yield Buffer.from("{}"); })()
    })
  });
  await assert.rejects(provider.generate({ prompt: "hello", maxOutputChars: 20 }), { code: "AI_PROVIDER_RESPONSE_TOO_LARGE" });
});

test("uses an explicit opt-in and requires complete provider configuration", () => {
  assert.equal(createConfiguredOpenAiCompatibleProvider({}), null);
  assert.equal(createConfiguredOpenAiCompatibleProvider({ BALABASE_AI_OPENAI_COMPATIBLE_ENABLED: "false" }), null);
  assert.throws(() => createConfiguredOpenAiCompatibleProvider({ BALABASE_AI_OPENAI_COMPATIBLE_ENABLED: "true" }));
  const provider = createConfiguredOpenAiCompatibleProvider({
    BALABASE_AI_OPENAI_COMPATIBLE_ENABLED: "true",
    BALABASE_AI_OPENAI_COMPATIBLE_BASE_URL: config.baseUrl,
    BALABASE_AI_OPENAI_COMPATIBLE_API_KEY: config.apiKey,
    BALABASE_AI_OPENAI_COMPATIBLE_MODEL: config.model
  }, async () => response({ data: [] }));
  assert.equal(typeof provider.generate, "function");
  assert.equal(typeof provider.checkHealth, "function");
});

test("reports health without exposing provider response data", async () => {
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async url => {
      assert.equal(url, "https://ai.example.test/v1/models");
      return response({ data: [] });
    }
  });
  assert.equal(await provider.checkHealth(), true);
  const unavailable = createOpenAiCompatibleProvider({
    ...config, fetchImpl: async () => { throw new Error("secret transport detail"); }
  });
  assert.equal(await unavailable.checkHealth(), false);
});


test("preserves multibyte UTF-8 characters split across response chunks", async () => {
  const payload = JSON.stringify({ choices: [{ message: { content: "answer 😀" } }] });
  const encoded = Buffer.from(payload, "utf8");
  const split = encoded.indexOf(Buffer.from("😀")) + 2;
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      body: (async function* () {
        yield encoded.subarray(0, split);
        yield encoded.subarray(split);
      })()
    })
  });
  const result = await provider.generate({ prompt: "hello", maxOutputChars: 50 });
  assert.equal(result.text, "answer 😀");
});


test("rejects redirects instead of forwarding prompts or credentials", async () => {
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async (_url, options) => {
      assert.equal(options.redirect, "error");
      return response({}, { ok: false, status: 302 });
    }
  });
  await assert.rejects(
    provider.generate({ prompt: "private prompt", maxOutputChars: 100 }),
    { code: "AI_PROVIDER_HTTP_ERROR" }
  );
  const healthProvider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async (_url, options) => {
      assert.equal(options.redirect, "error");
      return response({}, { ok: false, status: 302 });
    }
  });
  assert.equal(await healthProvider.checkHealth(), false);
});
 
test("preserves upstream HTTP status as safe diagnostic metadata", async () => {
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async () => response({ error: { message: "private upstream detail" } }, { ok: false, status: 401 })
  });
  await assert.rejects(
    provider.generate({ prompt: "hello", maxOutputChars: 20 }),
    error => error.code === "AI_PROVIDER_HTTP_ERROR" && error.status === 503 && error.upstreamStatus === 401
  );
});

test("bounds Fetch Web ReadableStream responses while preserving split UTF-8", async () => {
  const payload = JSON.stringify({ choices: [{ message: { content: "answer 😀" } }] });
  const bytes = new TextEncoder().encode(payload);
  const split = payload.indexOf("😀") >= 0 ? new TextEncoder().encode(payload.slice(0, payload.indexOf("😀"))).length + 2 : 1;
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(0, split));
          controller.enqueue(bytes.slice(split));
          controller.close();
        }
      })
    })
  });
  const result = await provider.generate({ prompt: "hello", maxOutputChars: 50 });
  assert.equal(result.text, "answer 😀");
});

test("cancels an oversized Fetch Web ReadableStream before buffering the full response", async () => {
  let cancelled = false;
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      body: new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(600 * 1024));
        },
        cancel() { cancelled = true; }
      })
    })
  });
  await assert.rejects(
    provider.generate({ prompt: "hello", maxOutputChars: 20 }),
    { code: "AI_PROVIDER_RESPONSE_TOO_LARGE" }
  );
  assert.equal(cancelled, true);
});


test("streams incremental text deltas from bounded SSE events", async () => {
  let sent;
  const bytes = new TextEncoder().encode([
    'data: {"choices":[{"delta":{"content":"First "}}]}',
    'data: {"choices":[{"delta":{"content":"second 😀"}}]}',
    "data: [DONE]",
    ""
  ].join("\n\n"));
  const provider = createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async (_url, options) => {
      sent = JSON.parse(options.body);
      assert.equal(options.headers.Accept, "text/event-stream");
      return {
        ok: true, status: 200,
        body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } })
      };
    }
  });
  const chunks = [];
  for await (const chunk of provider.stream({ prompt: "hello", maxOutputChars: 40 })) chunks.push(chunk);
  assert.equal(sent.stream, true);
  assert.deepEqual(chunks, ["First ", "second 😀"]);
});

test("rejects malformed SSE events and enforces the streamed output limit", async () => {
  const makeProvider = data => createOpenAiCompatibleProvider({
    ...config,
    fetchImpl: async () => ({
      ok: true, status: 200,
      body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(data)); controller.close(); } })
    })
  });
  const malformed = makeProvider("data: not-json\n\n");
  await assert.rejects(async () => {
    for await (const _chunk of malformed.stream({ prompt: "hello", maxOutputChars: 20 })) {}
  }, { code: "INVALID_AI_PROVIDER_RESPONSE" });
  const oversized = makeProvider('data: {"choices":[{"delta":{"content":"too long"}}]}\n\ndata: [DONE]\n\n');
  await assert.rejects(async () => {
    for await (const _chunk of oversized.stream({ prompt: "hello", maxOutputChars: 3 })) {}
  }, { code: "AI_OUTPUT_TOO_LARGE" });
});
