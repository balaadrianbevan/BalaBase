/*
 * BALABASE AI INFERENCE GATEWAY
 * Cloudflare Workers AI adapter for BalaBase's OpenAI-compatible provider.
 * The AI binding is free-tier bounded by Cloudflare's published daily Neuron allocation.
 * FOR THE GLORY OF YAHUAH
 */

const MAX_BODY_BYTES = 24 * 1024;
const MAX_INPUT_CHARS = 12000;
const MAX_OUTPUT_TOKENS = 2048;
const MAX_OUTPUT_CHARS = 24000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MODEL_ID = "balabase-free-chat";
const CLOUDFLARE_MODEL = "@cf/google/gemma-4-26b-a4b-it";

function json(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers
    }
  });
}

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  ));
}

async function constantTimeEqual(left, right) {
  const [a, b] = await Promise.all([digest(left), digest(right)]);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a[index] ^ b[index];
  }
  return difference === 0;
}

async function authorized(request, env) {
  const secret = env.BALABASE_SHARED_SECRET;
  const supplied = request.headers.get("authorization") || "";
  if (typeof secret !== "string" || secret.length < 32 ||
      !supplied.startsWith("Bearer ") || supplied.length > 4200) return false;
  return constantTimeEqual(supplied.slice(7), secret);
}

async function readJson(request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const body = new TextDecoder().decode(bytes);
  try {
    const value = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function validMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 12) return false;
  let total = 0;
  for (const message of messages) {
    if (!message || typeof message !== "object" ||
        !["system", "user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" || !message.content.trim()) return false;
    total += message.content.length;
    if (total > MAX_INPUT_CHARS) return false;
  }
  return true;
}

function boundedEventStream(source) {
  if (!source || typeof source.getReader !== "function") {
    throw Object.assign(new Error("The inference provider did not return a readable stream."), {
      code: "AI_STREAM_UNAVAILABLE"
    });
  }
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let totalBytes = 0;
  let outputChars = 0;

  function inspectLine(line) {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let event;
    try { event = JSON.parse(data); } catch {
      throw Object.assign(new Error("The inference provider returned an invalid stream event."), {
        code: "AI_STREAM_INVALID_EVENT"
      });
    }
    if (event?.error) {
      throw Object.assign(new Error("The inference provider reported a stream error."), {
        code: "AI_STREAM_PROVIDER_ERROR"
      });
    }
    const content = event?.choices?.[0]?.delta?.content;
    if (typeof content === "string") outputChars += content.length;
    else if (Array.isArray(content)) {
      outputChars += content.reduce((total, part) =>
        total + (typeof part?.text === "string" ? part.text.length : 0), 0);
    }
    if (outputChars > MAX_OUTPUT_CHARS) {
      throw Object.assign(new Error("The inference response exceeded its output limit."), {
        code: "AI_OUTPUT_TOO_LARGE"
      });
    }
  }

  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          pending += decoder.decode();
          if (pending.trim()) inspectLine(pending.trim());
          controller.close();
          reader.releaseLock();
          return;
        }
        const chunk = typeof value === "string" ? new TextEncoder().encode(value) : value;
        totalBytes += chunk.byteLength;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          throw Object.assign(new Error("The inference stream exceeded its response limit."), {
            code: "AI_STREAM_TOO_LARGE"
          });
        }
        pending += decoder.decode(chunk, { stream: true });
        let newline;
        while ((newline = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, newline).replace(/\r$/, "");
          pending = pending.slice(newline + 1);
          inspectLine(line);
        }
        controller.enqueue(chunk);
      } catch (error) {
        console.error(JSON.stringify({
          event: "balabase.ai.stream_failed",
          code: typeof error?.code === "string" ? error.code : "AI_STREAM_FAILED",
          errorName: typeof error?.name === "string" ? error.name : "Error"
        }));
        await reader.cancel().catch(() => {});
        controller.error(new Error("AI inference stream failed."));
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
    }
  });
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/healthz" && request.method === "GET") {
    return json(200, { status: "ok", service: "BalaAI inference gateway" });
  }
  if (!["/v1/models", "/v1/chat/completions"].includes(url.pathname)) {
    return json(404, { error: { message: "Endpoint not found.", type: "not_found" } });
  }
  if (request.headers.has("origin")) {
    return json(403, { error: { message: "Browser-origin requests are not accepted.", type: "forbidden" } });
  }
  if (!await authorized(request, env)) {
    return json(401, { error: { message: "Authentication required.", type: "authentication_error" } });
  }
  if (url.pathname === "/v1/models") {
    if (request.method !== "GET") return json(405, { error: { message: "Method not allowed." } });
    return json(200, { object: "list", data: [{ id: MODEL_ID, object: "model", owned_by: "balabase" }] });
  }
  if (request.method !== "POST") {
    return json(405, { error: { message: "Method not allowed." } });
  }
  if (!env.AI || typeof env.AI.run !== "function") {
    return json(503, { error: { message: "Workers AI binding is unavailable.", type: "server_error" } });
  }

  const body = await readJson(request);
  if (!body || Object.keys(body).some(key => !["model", "messages", "max_tokens", "temperature", "stream"].includes(key)) ||
      (body.model && body.model !== MODEL_ID) ||
      (body.stream !== undefined && typeof body.stream !== "boolean") ||
      !validMessages(body.messages)) {
    return json(400, { error: { message: "Invalid or unsupported chat-completion request.", type: "invalid_request_error" } });
  }
  const requestedMaxTokens = body.max_tokens === undefined ? 1024 : body.max_tokens;
  if (!Number.isSafeInteger(requestedMaxTokens) || requestedMaxTokens < 1) {
    return json(400, { error: { message: "Requested output limit is invalid.", type: "invalid_request_error" } });
  }
  const maxTokens = Math.min(requestedMaxTokens, MAX_OUTPUT_TOKENS);
  const requestId = crypto.randomUUID();

  try {
    const input = {
      messages: body.messages,
      max_tokens: maxTokens,
      temperature: typeof body.temperature === "number" && body.temperature >= 0 && body.temperature <= 1
        ? body.temperature : 0.3,
      chat_template_kwargs: { enable_thinking: false },
      ...(body.stream === true ? { stream: true } : {})
    };
    const result = await env.AI.run(CLOUDFLARE_MODEL, input);
    if (body.stream === true) {
      const stream = boundedEventStream(result);
      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store, no-transform",
          "x-content-type-options": "nosniff",
          "x-accel-buffering": "no",
          "x-request-id": requestId
        }
      });
    }
    const content = typeof result === "string"
      ? result
      : (typeof result?.response === "string"
        ? result.response
        : result?.choices?.[0]?.message?.content);
    if (typeof content !== "string" || !content.trim()) {
      return json(502, { error: { message: "The inference model returned no text.", type: "server_error" } }, { "x-request-id": requestId });
    }
    if (content.length > MAX_OUTPUT_CHARS) {
      return json(502, { error: { message: "The inference model response exceeded the output limit.", type: "server_error" } }, { "x-request-id": requestId });
    }
    return json(200, {
      id: "chatcmpl-" + requestId,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: MODEL_ID,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }]
    }, { "x-request-id": requestId });
  } catch (error) {
    const upstreamStatus = Number.isInteger(error?.status) ? error.status : null;
    const status = upstreamStatus === 429 ? 429 : 503;
    console.error(JSON.stringify({
      event: "balabase.ai.inference_failed",
      requestId,
      code: typeof error?.code === "string" ? error.code : "AI_INFERENCE_UNAVAILABLE",
      upstreamStatus,
      errorName: typeof error?.name === "string" ? error.name : "Error"
    }));
    return json(status, {
      error: {
        message: status === 429
          ? "The inference provider is temporarily rate-limited."
          : "Free inference is temporarily unavailable.",
        type: "server_error",
        code: "AI_INFERENCE_UNAVAILABLE",
        request_id: requestId
      }
    }, { "x-request-id": requestId });
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  }
};
