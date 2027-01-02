/*
 * BALABASE JAVASCRIPT DEVELOPER CLIENT
 * Uses project-scoped API keys; never sends credentials in URLs.
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const MAX_REALTIME_FRAME_CHARS = 1024 * 1024;
const MAX_REALTIME_PAYLOAD_BYTES = 64 * 1024;
const MAX_FILE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_DATABASE_BATCH_OPERATIONS = 50;

function requiredText(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 256) {
    throw new TypeError(`${label} must be a non-empty string of at most 256 characters.`);
  }
  return value.trim();
}

function encode(value, label) {
  return encodeURIComponent(requiredText(value, label));
}

export class BalaBaseApiError extends Error {
  constructor(message, { status = 0, code = "BALABASE_API_ERROR", details = null } = {}) {
    super(message);
    this.name = "BalaBaseApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class BalaBaseClient {
  constructor({ baseUrl, apiKey, fetchImpl = globalThis.fetch } = {}) {
    if (typeof baseUrl !== "string" || !baseUrl.trim()) {
      throw new TypeError("A BalaBase API base URL is required.");
    }
    const parsed = new URL(baseUrl);
    const localHttp = parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !localHttp) {
      throw new TypeError("BalaBase API URLs must use HTTPS (HTTP is allowed only on localhost).");
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new TypeError("The API base URL must not contain credentials, query parameters, or a fragment.");
    }
    if (typeof apiKey !== "string" || !/^bb_live_[A-Za-z0-9_-]{32,}$/.test(apiKey)) {
      throw new TypeError("A valid project-scoped BalaBase API key is required.");
    }
    if (typeof fetchImpl !== "function") {
      throw new TypeError("A fetch implementation is required.");
    }

    this.baseUrl = parsed.toString().replace(/\/$/, "");
    this.apiKey = apiKey;
    this.fetch = fetchImpl;

    this.database = Object.freeze({
      listCollections: (projectId, options = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections`, options
      ),
      createCollection: (projectId, body, options = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections`,
        { ...options, method: "POST", body }
      ),
      listRecords: (projectId, collectionId, options = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections/${encode(collectionId, "Collection ID")}/records`, options
      ),
      createRecord: (projectId, collectionId, body, { contractId, ...options } = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections/${encode(collectionId, "Collection ID")}/records${contractId ? `?contractId=${encode(contractId, "Data contract ID")}` : ""}`,
        { ...options, method: "POST", body }
      ),
      getRecord: (projectId, collectionId, recordId, options = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections/${encode(collectionId, "Collection ID")}/records/${encode(recordId, "Record ID")}`, options
      ),
      updateRecord: (projectId, collectionId, recordId, body, { contractId, ...options } = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections/${encode(collectionId, "Collection ID")}/records/${encode(recordId, "Record ID")}${options.contractId ? `?contractId=${encode(options.contractId, "Data contract ID")}` : ""}`,
        { ...options, method: "PATCH", body }
      ),
      deleteRecord: (projectId, collectionId, recordId, options = {}) => this.request(
        `/api/database/projects/${encode(projectId, "Project ID")}/collections/${encode(collectionId, "Collection ID")}/records/${encode(recordId, "Record ID")}`,
        { ...options, method: "DELETE" }
      ),
      batch: (projectId, operations, options = {}) => {
        if (!Array.isArray(operations) || operations.length < 1 || operations.length > MAX_DATABASE_BATCH_OPERATIONS) {
          throw new TypeError("A database batch must contain between 1 and 50 operations.");
        }
        for (const operation of operations) {
          if (!operation || typeof operation !== "object" || Array.isArray(operation) ||
              !["create", "update", "delete"].includes(operation.type) ||
              typeof operation.collectionId !== "string" || !operation.collectionId.trim()) {
            throw new TypeError("A database batch contains an invalid operation.");
          }
          if (operation.type !== "create" && (typeof operation.recordId !== "string" || !operation.recordId.trim())) {
            throw new TypeError("Database update and delete operations require a record ID.");
          }
          if (operation.type !== "delete" && (!operation.data || typeof operation.data !== "object" || Array.isArray(operation.data))) {
            throw new TypeError("Database create and update operations require object data.");
          }
        }
        return this.request(
          `/api/database/projects/${encode(projectId, "Project ID")}/transactions`,
          { ...options, method: "POST", body: { operations } }
        );
      }
    });

    this.ai = Object.freeze({
      generate: (projectId, request, options = {}) => {
        if (!request || typeof request !== "object" || Array.isArray(request)) {
          throw new TypeError("An AI generation request object is required.");
        }
        const hasPrompt = Object.prototype.hasOwnProperty.call(request, "prompt");
        const hasMessages = Object.prototype.hasOwnProperty.call(request, "messages");
        if (hasPrompt === hasMessages) throw new TypeError("Provide either prompt or messages, but not both.");
        if (hasPrompt && (typeof request.prompt !== "string" || !request.prompt.trim() || request.prompt.length > 12000)) {
          throw new TypeError("AI prompt must contain 1–12000 characters.");
        }
        if (hasMessages) {
          if (!Array.isArray(request.messages) || request.messages.length < 1 || request.messages.length > 12) {
            throw new TypeError("AI conversations must contain between 1 and 12 messages.");
          }
          let total = 0;
          for (const message of request.messages) {
            if (!message || typeof message !== "object" ||
                !["system", "user", "assistant"].includes(message.role) ||
                typeof message.content !== "string" || !message.content.trim()) {
              throw new TypeError("AI conversation contains an invalid message.");
            }
            total += message.content.length;
            if (total > 12000) throw new TypeError("AI conversation exceeds the 12000-character input limit.");
          }
        }
        const body = {
          ...(request.provider !== undefined ? { provider: request.provider } : {}),
          ...(hasPrompt ? { prompt: request.prompt } : { messages: request.messages }),
          ...(request.model !== undefined ? { model: request.model } : {})
        };
        return this.request(
          `/api/ai/projects/${encode(projectId, "Project ID")}/generate`,
          { ...options, method: "POST", body }
        );
      },
      generateConversation: (projectId, messages, { provider, model, ...options } = {}) =>
        this.ai.generate(projectId, { provider, model, messages }, options),
      getDailyUsage: (projectId, options = {}) => this.request(
        `/api/ai/projects/${encode(projectId, "Project ID")}/usage`,
        options
      )
    });

    this.health = Object.freeze({
      getStatus: (options = {}) => this.request("/health", options),
      getReadiness: async (options = {}) => {
        const status = await this.request("/health", options);
        return status.readiness;
      }
    });

    this.storage = Object.freeze({
      getQuota: (projectId, options = {}) => this.request(
        `/api/storage/projects/${encode(projectId, "Project ID")}/quota`, options
      ),
      listFiles: (projectId, options = {}) => this.request(
        `/api/storage/projects/${encode(projectId, "Project ID")}/files`, options
      ),
      uploadFile: (projectId, filename, content, contentType = "application/octet-stream", options = {}) => {
        const name = requiredText(filename, "Filename");
        if (!(typeof content === "string" || content instanceof ArrayBuffer ||
            ArrayBuffer.isView(content) || (typeof Blob !== "undefined" && content instanceof Blob))) {
          throw new TypeError("File content must be a string, Blob, ArrayBuffer, or typed array.");
        }
        const contentBytes = typeof content === "string"
          ? new TextEncoder().encode(content).byteLength
          : typeof Blob !== "undefined" && content instanceof Blob
            ? content.size
            : content.byteLength;
        if (contentBytes > MAX_FILE_UPLOAD_BYTES) {
          throw new TypeError("File content exceeds the 10 MiB BalaBase upload limit.");
        }
        return this.request(
          `/api/storage/projects/${encode(projectId, "Project ID")}/files`,
          {
            ...options,
            method: "POST",
            body: content,
            headers: {
              "Content-Type": requiredText(contentType, "Content type"),
              "X-File-Name": name
            },
            rawBody: true
          }
        );
      },
      downloadFile: (projectId, fileId, options = {}) => this.request(
        `/api/storage/projects/${encode(projectId, "Project ID")}/files/${encode(fileId, "File ID")}`,
        { ...options, responseType: "arrayBuffer" }
      ),
      deleteFile: (projectId, fileId, options = {}) => this.request(
        `/api/storage/projects/${encode(projectId, "Project ID")}/files/${encode(fileId, "File ID")}`,
        { ...options, method: "DELETE" }
      )
    });

    this.functions = Object.freeze({
      enqueue: (projectId, { functionName, payload = null, maxAttempts = 3 }, options = {}) => {
        const name = requiredText(functionName, "Function name");
        if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(name)) throw new TypeError("Function name is invalid.");
        if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new TypeError("maxAttempts must be an integer from 1 to 10.");
        return this.request(`/api/functions/projects/${encode(projectId, "Project ID")}/jobs`, {
          ...options, method: "POST", body: { functionName: name, payload, maxAttempts }
        });
      },
      listJobs: (projectId, { limit = 50 } = {}, options = {}) => {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Job limit must be an integer from 1 to 100.");
        return this.request(`/api/functions/projects/${encode(projectId, "Project ID")}/jobs?limit=${limit}`, options);
      },
      getJob: (projectId, jobId, options = {}) => this.request(
        `/api/functions/projects/${encode(projectId, "Project ID")}/jobs/${encode(jobId, "Job ID")}`,
        options
      ),
      waitForJob: async (projectId, jobId, {
        intervalMs = 1000, timeoutMs = 30000, signal
      } = {}) => {
        if (!Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 10000 ||
            !Number.isSafeInteger(timeoutMs) || timeoutMs < intervalMs || timeoutMs > 120000) {
          throw new TypeError("Job polling interval or timeout is invalid.");
        }
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (signal?.aborted) throw new BalaBaseApiError("Function job polling was cancelled.", { code: "REQUEST_CANCELLED" });
          const result = await this.request(
            `/api/functions/projects/${encode(projectId, "Project ID")}/jobs/${encode(jobId, "Job ID")}`,
            { signal, timeoutMs: Math.min(10000, Math.max(1, deadline - Date.now())) }
          );
          const job = result.job;
          if (job && ["succeeded", "failed"].includes(job.status)) return job;
          await new Promise((resolve, reject) => {
            let settled = false;
            const finish = callback => value => {
              if (settled) return;
              settled = true;
              if (signal) signal.removeEventListener("abort", onAbort);
              clearTimeout(timer);
              callback(value);
            };
            const done = finish(resolve);
            const fail = finish(reject);
            const onAbort = () => fail(new BalaBaseApiError("Function job polling was cancelled.", { code: "REQUEST_CANCELLED" }));
            const timer = setTimeout(done, Math.min(intervalMs, Math.max(1, deadline - Date.now())));
            if (signal) {
              if (signal.aborted) onAbort();
              else signal.addEventListener("abort", onAbort, { once: true });
            }
          });
        }
        throw new BalaBaseApiError("Function job polling timed out.", { code: "JOB_POLL_TIMEOUT" });
      }
    });

    this.realtime = Object.freeze({
      publish: (projectId, topic, payload, type = "message", options = {}) => {
        const cleanTopic = requiredText(topic, "Realtime topic");
        const cleanType = requiredText(type, "Event type");
        if (cleanTopic.length > 128) throw new TypeError("Realtime topic must be at most 128 characters.");
        if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,79}$/.test(cleanType)) throw new TypeError("Realtime event type is invalid.");
        let payloadBytes;
        try { payloadBytes = new TextEncoder().encode(JSON.stringify({ type: cleanType, payload: payload ?? null })).byteLength; }
        catch { throw new TypeError("Realtime payload must be JSON serializable."); }
        if (payloadBytes > MAX_REALTIME_PAYLOAD_BYTES) throw new TypeError("Realtime payload exceeds the 64 KiB event limit.");
        return this.request(
          `/api/realtime/projects/${encode(projectId, "Project ID")}/events?topic=${encodeURIComponent(cleanTopic)}`,
          { ...options, method: "POST", body: { type: cleanType, payload } }
        );
      },
      subscribe: (projectId, topic, options = {}) => this.#subscribeRealtime(projectId, topic, options),
      subscribeWithReconnect: (projectId, topic, options = {}) => this.#subscribeRealtimeWithReconnect(projectId, topic, options)
    });
  }

  async request(path, {
    method = "GET",
    body,
    headers = {},
    rawBody = false,
    responseType = "json",
    signal,
    timeoutMs = 30000
  } = {}) {
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
      throw new TypeError("API paths must be absolute paths on the configured BalaBase host.");
    }
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
      throw new TypeError("Request timeout must be an integer from 1 to 120000 ms.");
    }
    if (signal && typeof signal.addEventListener !== "function") {
      throw new TypeError("Request signal must be an AbortSignal.");
    }
    const requestHeaders = new Headers(headers);
    requestHeaders.set("Authorization", `Bearer ${this.apiKey}`);
    requestHeaders.set("Accept", responseType === "json" ? "application/json" : "*/*");
    let requestBody;
    if (body !== undefined) {
      if (rawBody) {
        requestBody = body;
      } else {
        requestHeaders.set("Content-Type", "application/json");
        requestBody = JSON.stringify(body);
      }
    }

    const controller = new AbortController();
    let timedOut = false;
    const abortExternal = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener("abort", abortExternal, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("BalaBase request timed out."));
    }, timeoutMs);

    let response;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers: requestHeaders,
        body: requestBody,
        signal: controller.signal
      });
    } catch {
      if (timedOut) {
        throw new BalaBaseApiError("The BalaBase API request timed out.", {
          code: "REQUEST_TIMEOUT"
        });
      }
      if (signal?.aborted) {
        throw new BalaBaseApiError("The BalaBase API request was cancelled.", {
          code: "REQUEST_ABORTED"
        });
      }
      throw new BalaBaseApiError("Unable to reach the BalaBase API.", {
        code: "NETWORK_ERROR"
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortExternal);
    }

    if (responseType === "arrayBuffer") {
      if (!response.ok) {
        const details = await this.#readError(response);
        throw new BalaBaseApiError(details.error || "BalaBase API request failed.", {
          status: response.status,
          code: details.code || "BALABASE_API_ERROR",
          details
        });
      }
      return {
        data: await response.arrayBuffer(),
        contentType: response.headers.get("content-type"),
        headers: response.headers
      };
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success === false) {
      throw new BalaBaseApiError(payload?.error || "BalaBase API request failed.", {
        status: response.status,
        code: payload?.code || "BALABASE_API_ERROR",
        details: payload
      });
    }
    return payload;
  }

  async #readError(response) {
    return response.json().catch(() => ({
      error: "BalaBase API request failed.",
      code: "BALABASE_API_ERROR"
    }));
  }

  async #subscribeRealtime(projectId, topic, options = {}) {
    const cleanTopic = requiredText(topic, "Realtime topic");
    if (cleanTopic.length > 128) throw new TypeError("Realtime topic must be at most 128 characters.");
    const onEvent = options.onEvent ?? (() => {});
    const onError = options.onError ?? (() => {});
    const externalSignal = options.signal;
    const lastEventId = options.lastEventId ?? null;
    if (typeof onEvent !== "function" || typeof onError !== "function") {
      throw new TypeError("Realtime event and error handlers must be functions.");
    }
    if (lastEventId !== null &&
        (typeof lastEventId !== "string" || !/^[0-9a-f-]{36}$/i.test(lastEventId))) {
      throw new TypeError("Realtime lastEventId must be a valid UUID event ID.");
    }
    if (externalSignal && typeof externalSignal.addEventListener !== "function") {
      throw new TypeError("Realtime signal must be an AbortSignal.");
    }
    const path = `/api/realtime/projects/${encode(projectId, "Project ID")}/events?topic=${encodeURIComponent(cleanTopic)}`;
    const controller = new AbortController();
    const abortExternal = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted) {
      throw new BalaBaseApiError("The BalaBase realtime subscription was cancelled.", {
        code: "REQUEST_ABORTED"
      });
    }
    externalSignal?.addEventListener("abort", abortExternal, { once: true });
    let response;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method: "GET",
        headers: new Headers({
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "text/event-stream",
          ...(lastEventId ? { "Last-Event-ID": lastEventId } : {})
        }),
        signal: controller.signal
      });
    } catch {
      externalSignal?.removeEventListener("abort", abortExternal);
      if (externalSignal?.aborted) {
        throw new BalaBaseApiError("The BalaBase realtime subscription was cancelled.", {
          code: "REQUEST_ABORTED"
        });
      }
      throw new BalaBaseApiError("Unable to open the BalaBase realtime stream.", {
        code: "REALTIME_NETWORK_ERROR"
      });
    }
    if (!response.ok) {
      const details = await this.#readError(response);
      externalSignal?.removeEventListener("abort", abortExternal);
      throw new BalaBaseApiError(details.error || "Unable to open the BalaBase realtime stream.", {
        status: response.status,
        code: details.code || "REALTIME_API_ERROR",
        details
      });
    }
    if (!response.body || typeof response.body.getReader !== "function") {
      externalSignal?.removeEventListener("abort", abortExternal);
      throw new BalaBaseApiError("The response does not support streaming.", {
        status: response.status,
        code: "REALTIME_STREAM_UNAVAILABLE"
      });
    }

    const reader = response.body.getReader();
    const done = (async () => {
      const decoder = new TextDecoder();
      let buffer = "";
      const dispatch = frame => {
        let id = null;
        let event = "message";
        const data = [];
        for (const line of frame.replace(/\r/g, "").split("\n")) {
          if (line.startsWith(":")) continue;
          const separator = line.indexOf(":");
          const field = separator < 0 ? line : line.slice(0, separator);
          const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
          if (field === "id") id = value;
          else if (field === "event") event = value || "message";
          else if (field === "data") data.push(value);
        }
        if (!data.length) return;
        const raw = data.join("\n");
        let parsed = raw;
        try { parsed = JSON.parse(raw); } catch {}
        try { onEvent(Object.freeze({ id, event, data: parsed })); }
        catch (error) { try { onError(error); } catch {} }
      };
      try {
        while (!controller.signal.aborted) {
          const { done: ended, value } = await reader.read();
          if (ended) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > MAX_REALTIME_FRAME_CHARS) {
            throw new BalaBaseApiError("Realtime event exceeded the 1 MiB frame limit.", {
              status: response.status,
              code: "REALTIME_EVENT_TOO_LARGE"
            });
          }
          buffer = buffer.replace(/\r\n/g, "\n");
          let boundary;
          while ((boundary = buffer.indexOf("\n\n")) !== -1) {
            dispatch(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) dispatch(buffer);
      } catch (error) {
        if (!controller.signal.aborted) {
          try { onError(error); } catch {}
        }
      } finally {
        try { reader.releaseLock(); } catch {}
        externalSignal?.removeEventListener("abort", abortExternal);
      }
    })();
    return Object.freeze({
      close: () => controller.abort(),
      done
    });
  }

  async #subscribeRealtimeWithReconnect(projectId, topic, options = {}) {
    const {
      maxAttempts = 10,
      initialDelayMs = 500,
      maxDelayMs = 10000,
      onReconnect = () => {},
      onEvent = () => {},
      onError = () => {},
      signal: externalSignal,
      lastEventId: initialEventId = null
    } = options;
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 0 || maxAttempts > 50 ||
        !Number.isSafeInteger(initialDelayMs) || initialDelayMs < 100 || initialDelayMs > 30000 ||
        !Number.isSafeInteger(maxDelayMs) || maxDelayMs < initialDelayMs || maxDelayMs > 60000) {
      throw new TypeError("Realtime reconnect limits are invalid.");
    }
    if (typeof onReconnect !== "function" || typeof onEvent !== "function" || typeof onError !== "function") {
      throw new TypeError("Realtime reconnect callbacks must be functions.");
    }
    const controller = new AbortController();
    const abortExternal = () => controller.abort(externalSignal?.reason);
    if (externalSignal && typeof externalSignal.addEventListener !== "function") {
      throw new TypeError("Realtime signal must be an AbortSignal.");
    }
    if (externalSignal?.aborted) {
      throw new BalaBaseApiError("The BalaBase realtime subscription was cancelled.", {
        code: "REQUEST_ABORTED"
      });
    }
    externalSignal?.addEventListener("abort", abortExternal, { once: true });
    let lastEventId = initialEventId;
    let activeStream;
    let closed = false;
    const openStream = () => this.#subscribeRealtime(projectId, topic, {
      ...options,
      signal: controller.signal,
      lastEventId,
      onEvent(event) {
        if (typeof event?.id === "string" && /^[0-9a-f-]{36}$/i.test(event.id)) {
          lastEventId = event.id;
        }
        onEvent(event);
      },
      onError
    });
    try {
      activeStream = await openStream();
    } catch (error) {
      externalSignal?.removeEventListener("abort", abortExternal);
      throw error;
    }
    const wait = ms => new Promise((resolve, reject) => {
      if (controller.signal.aborted) { resolve(); return; }
      const timer = setTimeout(() => {
        controller.signal.removeEventListener("abort", abort);
        resolve();
      }, ms);
      const abort = () => {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", abort);
        resolve();
      };
      controller.signal.addEventListener("abort", abort, { once: true });
    });
    const done = (async () => {
      let attempts = 0;
      try {
        while (!controller.signal.aborted) {
          await activeStream.done;
          if (controller.signal.aborted) break;
          if (attempts >= maxAttempts) {
            throw new BalaBaseApiError("Realtime stream ended after the configured reconnect limit.", {
              code: "REALTIME_RECONNECT_EXHAUSTED"
            });
          }
          let connected = false;
          let lastError = null;
          while (!connected && attempts < maxAttempts && !controller.signal.aborted) {
            attempts++;
            const delay = Math.min(maxDelayMs, initialDelayMs * (2 ** Math.min(attempts - 1, 10)));
            await wait(delay);
            if (controller.signal.aborted) break;
            try {
              activeStream = await openStream();
              connected = true;
              try { onReconnect(Object.freeze({ attempt: attempts, lastEventId })); }
              catch (error) { try { onError(error); } catch {} }
            } catch (error) {
              lastError = error;
              try { onError(error); } catch {}
              const retryable = error?.code === "REALTIME_NETWORK_ERROR" ||
                error?.status === 408 || error?.status === 425 || error?.status === 429 ||
                (Number.isInteger(error?.status) && error.status >= 500);
              if (!retryable) throw error;
            }
          }
          if (controller.signal.aborted) break;
          if (!connected) {
            if (lastError) throw lastError;
            throw new BalaBaseApiError("Realtime stream could not reconnect.", {
              code: "REALTIME_RECONNECT_EXHAUSTED"
            });
          }
        }
      } finally {
        closed = true;
        externalSignal?.removeEventListener("abort", abortExternal);
      }
    })();
    return Object.freeze({
      close: () => {
        if (closed || controller.signal.aborted) return false;
        controller.abort();
        return true;
      },
      done
    });
  }

}
