/*
 * BALABASE OPENAI-COMPATIBLE AI PROVIDER
 * Uses an explicitly configured operator endpoint and credential.
 * No credential is read from files, logs, or client requests.
 * FOR THE GLORY OF YAHUAH
 */

const MAX_RESPONSE_BYTES = 1024 * 1024;
const MODEL_PATTERN = /^[a-zA-Z0-9._:-]{1,100}$/;

export class OpenAiCompatibleProviderError extends Error {
  constructor(message, code = "AI_PROVIDER_ERROR", status = 502) {
    super(message);
    this.name = "OpenAiCompatibleProviderError";
    this.code = code;
    this.status = status;
  }
}

function validateEndpoint(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new TypeError("An AI provider base URL is required.");
  }
  let url;
  try { url = new URL(value); } catch {
    throw new TypeError("The AI provider base URL is invalid.");
  }
  const localHttp = url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  if ((url.protocol !== "https:" && !localHttp) ||
      url.username || url.password || url.search || url.hash) {
    throw new TypeError("The AI provider URL must use HTTPS and cannot contain credentials, query parameters, or fragments.");
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${pathname}/`;
}

function validateApiKey(value) {
  if (typeof value !== "string" || value.length < 8 || value.length > 4096 ||
      /[\u0000-\u0020\u007f]/.test(value)) {
    throw new TypeError("The AI provider API credential is invalid.");
  }
  return value;
}

async function readBoundedJson(response) {
  const declaredLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    await response.body?.cancel?.().catch?.(() => {});
    throw new OpenAiCompatibleProviderError("AI provider response exceeded the size limit.", "AI_PROVIDER_RESPONSE_TOO_LARGE", 502);
  }

  const chunks = [];
  let size = 0;
  const append = chunk => {
    const buffer = Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      throw new OpenAiCompatibleProviderError("AI provider response exceeded the size limit.", "AI_PROVIDER_RESPONSE_TOO_LARGE", 502);
    }
    chunks.push(buffer);
  };

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        try {
          append(value);
        } catch (error) {
          await reader.cancel().catch(() => {});
          throw error;
        }
      }
    } finally {
      reader.releaseLock();
    }
  } else if (response.body && typeof response.body[Symbol.asyncIterator] === "function") {
    const iterator = response.body[Symbol.asyncIterator]();
    try {
      while (true) {
        const { done, value } = await iterator.next();
        if (done) break;
        try {
          append(value);
        } catch (error) {
          await iterator.return?.().catch?.(() => {});
          throw error;
        }
      }
    } finally {
      // Iterator cleanup is performed on overflow above; normal completion is already closed.
    }
  } else {
    const body = await response.text();
    append(Buffer.from(body, "utf8"));
  }

  const body = Buffer.concat(chunks, size).toString("utf8");
  try { return JSON.parse(body); } catch {
    throw new OpenAiCompatibleProviderError("AI provider returned an invalid response.", "INVALID_AI_PROVIDER_RESPONSE", 502);
  }
}

function extractText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = content.map(part => part && typeof part.text === "string" ? part.text : "");
    if (parts.some(Boolean)) return parts.join("");
  }
  return null;
}

export function createOpenAiCompatibleProvider({
  baseUrl, apiKey, model, fetchImpl = globalThis.fetch
} = {}) {
  const endpointRoot = validateEndpoint(baseUrl);
  const credential = validateApiKey(apiKey);
  if (typeof model !== "string" || !MODEL_PATTERN.test(model)) {
    throw new TypeError("A valid default AI model is required.");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A Fetch-compatible implementation is required.");
  }

  const headers = Object.freeze({
    Authorization: `Bearer ${credential}`,
    "Content-Type": "application/json",
    Accept: "application/json"
  });
  const completionsUrl = new URL("chat/completions", endpointRoot).toString();
  const modelsUrl = new URL("models", endpointRoot).toString();

  return Object.freeze({
    async generate({ prompt, messages = null, model: requestedModel, maxOutputChars, signal } = {}) {
      const selectedModel = requestedModel || model;
      const normalizedMessages = messages === null
        ? (typeof prompt === "string" && prompt.trim() ? [{ role: "user", content: prompt }] : null)
        : messages;
      if (!Array.isArray(normalizedMessages) || normalizedMessages.length < 1 || normalizedMessages.length > 12 ||
          normalizedMessages.some(message => !message || typeof message !== "object" ||
            !["system", "user", "assistant"].includes(message.role) ||
            typeof message.content !== "string" || !message.content.trim()) ||
          normalizedMessages.reduce((total, message) => total + message.content.length, 0) > 12000 ||
          typeof maxOutputChars !== "number" || !Number.isSafeInteger(maxOutputChars) || maxOutputChars < 1 ||
          (requestedModel !== null && requestedModel !== undefined &&
            (typeof requestedModel !== "string" || !MODEL_PATTERN.test(requestedModel)))) {
        throw new OpenAiCompatibleProviderError("AI provider request is invalid.", "INVALID_AI_PROVIDER_REQUEST", 400);
      }
      let response;
      try {
        response = await fetchImpl(completionsUrl, {
          method: "POST",
          redirect: "error",
          headers,
          body: JSON.stringify({
            model: selectedModel,
            messages: normalizedMessages,
            max_tokens: Math.max(1, Math.ceil(maxOutputChars / 3))
          }),
          signal
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new OpenAiCompatibleProviderError("AI provider could not be reached.", "AI_PROVIDER_UNREACHABLE", 502);
      }
      if (!response?.ok) {
        const status = response?.status === 429 ? 429 : response?.status === 401 || response?.status === 403 ? 503 : 502;
        const error = new OpenAiCompatibleProviderError("AI provider rejected the generation request.", "AI_PROVIDER_HTTP_ERROR", status);
        error.upstreamStatus = Number.isInteger(response?.status) ? response.status : null;
        throw error;
      }
      const payload = await readBoundedJson(response);
      const choice = payload?.choices?.[0];
      const text = extractText(choice?.message?.content);
      if (typeof text !== "string" || !text.trim()) {
        throw new OpenAiCompatibleProviderError("AI provider returned no generated text.", "INVALID_AI_PROVIDER_RESPONSE", 502);
      }
      return Object.freeze({
        text,
        model: typeof payload.model === "string" && MODEL_PATTERN.test(payload.model)
          ? payload.model
          : selectedModel
      });
    },

    async *stream({ prompt, messages = null, model: requestedModel, maxOutputChars, signal } = {}) {
      const selectedModel = requestedModel || model;
      const normalizedMessages = messages === null
        ? (typeof prompt === "string" && prompt.trim() ? [{ role: "user", content: prompt }] : null)
        : messages;
      if (!Array.isArray(normalizedMessages) || normalizedMessages.length < 1 || normalizedMessages.length > 12 ||
          normalizedMessages.some(message => !message || typeof message !== "object" ||
            !["system", "user", "assistant"].includes(message.role) ||
            typeof message.content !== "string" || !message.content.trim()) ||
          normalizedMessages.reduce((total, message) => total + message.content.length, 0) > 12000 ||
          typeof maxOutputChars !== "number" || !Number.isSafeInteger(maxOutputChars) || maxOutputChars < 1 ||
          (requestedModel !== null && requestedModel !== undefined &&
            (typeof requestedModel !== "string" || !MODEL_PATTERN.test(requestedModel)))) {
        throw new OpenAiCompatibleProviderError("AI provider request is invalid.", "INVALID_AI_PROVIDER_REQUEST", 400);
      }
      let response;
      try {
        response = await fetchImpl(completionsUrl, {
          method: "POST",
          redirect: "error",
          headers: { ...headers, Accept: "text/event-stream" },
          body: JSON.stringify({
            model: selectedModel,
            messages: normalizedMessages,
            max_tokens: Math.max(1, Math.ceil(maxOutputChars / 3)),
            stream: true
          }),
          signal
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new OpenAiCompatibleProviderError("AI provider could not be reached.", "AI_PROVIDER_UNREACHABLE", 502);
      }
      if (!response?.ok) {
        const status = response?.status === 429 ? 429 : response?.status === 401 || response?.status === 403 ? 503 : 502;
        const error = new OpenAiCompatibleProviderError("AI provider rejected the generation request.", "AI_PROVIDER_HTTP_ERROR", status);
        error.upstreamStatus = Number.isInteger(response?.status) ? response.status : null;
        throw error;
      }
      if (!response.body || typeof response.body.getReader !== "function") {
        throw new OpenAiCompatibleProviderError("AI provider does not support streaming responses.", "AI_STREAM_UNSUPPORTED", 502);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let receivedBytes = 0;
      let outputChars = 0;
      let finished = false;
      const consumeLine = line => {
        if (!line.startsWith("data:")) return null;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") {
          if (data === "[DONE]") finished = true;
          return null;
        }
        let payload;
        try { payload = JSON.parse(data); } catch {
          throw new OpenAiCompatibleProviderError("AI provider returned an invalid streaming event.", "INVALID_AI_PROVIDER_RESPONSE", 502);
        }
        const content = payload?.choices?.[0]?.delta?.content;
        if (typeof content === "string") return content;
        if (Array.isArray(content)) return content.map(part => typeof part?.text === "string" ? part.text : "").join("");
        return null;
      };
      try {
        while (!finished) {
          if (signal?.aborted) throw signal.reason || new Error("AI request cancelled.");
          const { done, value } = await reader.read();
          if (done) break;
          receivedBytes += value.byteLength;
          if (receivedBytes > MAX_RESPONSE_BYTES) {
            throw new OpenAiCompatibleProviderError("AI provider response exceeded the size limit.", "AI_PROVIDER_RESPONSE_TOO_LARGE", 502);
          }
          pending += decoder.decode(value, { stream: true });
          let newline;
          while ((newline = pending.indexOf("\\n")) >= 0) {
            const line = pending.slice(0, newline).replace(/\\r$/, "");
            pending = pending.slice(newline + 1);
            const chunk = consumeLine(line);
            if (chunk) {
              outputChars += chunk.length;
              if (outputChars > maxOutputChars) {
                throw new OpenAiCompatibleProviderError("AI provider response exceeded the configured output limit.", "AI_OUTPUT_TOO_LARGE", 502);
              }
              yield chunk;
            }
            if (finished) break;
          }
        }
        pending += decoder.decode();
        if (!finished && pending.trim()) {
          const chunk = consumeLine(pending.trim());
          if (chunk) {
            outputChars += chunk.length;
            if (outputChars > maxOutputChars) throw new OpenAiCompatibleProviderError("AI provider response exceeded the configured output limit.", "AI_OUTPUT_TOO_LARGE", 502);
            yield chunk;
          }
        }
        if (outputChars === 0) {
          throw new OpenAiCompatibleProviderError("AI provider returned no generated text.", "INVALID_AI_PROVIDER_RESPONSE", 502);
        }
      } finally {
        if (!finished) await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },

    async checkHealth() {
      try {
        const response = await fetchImpl(modelsUrl, {
          method: "GET",
          redirect: "error",
          headers: { Authorization: headers.Authorization, Accept: "application/json" },
          signal: AbortSignal.timeout(5000)
        });
        return response?.ok === true;
      } catch {
        return false;
      }
    }
  });
}

/*
 * Providers are opt-in. The service starts without an external integration
 * unless the operator explicitly enables it and supplies all configuration.
 */
export function createConfiguredOpenAiCompatibleProvider(env = process.env, fetchImpl = globalThis.fetch) {
  if (env.BALABASE_AI_OPENAI_COMPATIBLE_ENABLED !== "true") return null;
  return createOpenAiCompatibleProvider({
    baseUrl: env.BALABASE_AI_OPENAI_COMPATIBLE_BASE_URL,
    apiKey: env.BALABASE_AI_OPENAI_COMPATIBLE_API_KEY,
    model: env.BALABASE_AI_OPENAI_COMPATIBLE_MODEL,
    fetchImpl
  });
}
