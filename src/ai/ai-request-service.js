/*
 * BALABASE AI REQUEST SERVICE
 * Project-authorized provider execution with injected atomic quotas.
 * No provider is enabled by this service.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";
import { PERMISSIONS } from "../security/permissions.js";

const PROVIDER_NAME = /^[a-z][a-z0-9._-]{0,63}$/;

export class AiRequestError extends Error {
  constructor(message, code = "AI_REQUEST_ERROR", status = 400) {
    super(message);
    this.name = "AiRequestError";
    this.code = code;
    this.status = status;
  }
}

export class BalaBaseAiRequestService {
  constructor({ registry, projectAuthorization, usageStore, limits = {} } = {}) {
    if (!registry || typeof registry.get !== "function" ||
        !projectAuthorization || typeof projectAuthorization.requireAccess !== "function" ||
        !usageStore || typeof usageStore.consume !== "function") {
      throw new TypeError("AI provider registry, project authorization and atomic usage store are required.");
    }
    this.registry = registry;
    this.projectAuthorization = projectAuthorization;
    this.usageStore = usageStore;
    this.limits = Object.freeze({
      maxInputChars: limits.maxInputChars ?? 12000,
      maxOutputChars: limits.maxOutputChars ?? 24000,
      maxRequestsPerDay: limits.maxRequestsPerDay ?? 100,
      timeoutMs: limits.timeoutMs ?? 30000
    });
    for (const [key, value] of Object.entries(this.limits)) {
      if (!Number.isSafeInteger(value) || value < 1) {
        throw new AiRequestError(`Invalid ${key} limit.`, "INVALID_AI_LIMITS");
      }
    }
  }

  async generate({ securityContext, projectId, provider, prompt, model = null, signal = null } = {}) {
    if (signal !== null && (!signal || typeof signal.aborted !== "boolean" ||
        typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function")) {
      throw new AiRequestError("AI cancellation signal is invalid.", "INVALID_AI_SIGNAL");
    }
    if (signal?.aborted) {
      throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
    }
    if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) {
      throw new AiRequestError("A valid project ID is required.", "INVALID_PROJECT_ID");
    }
    if (typeof provider !== "string" || !PROVIDER_NAME.test(provider)) {
      throw new AiRequestError("AI provider name is invalid.", "INVALID_PROVIDER");
    }
    if (typeof prompt !== "string" || !prompt.trim() ||
        prompt.length > this.limits.maxInputChars) {
      throw new AiRequestError("Prompt is empty or exceeds the configured input limit.", "INVALID_PROMPT", 413);
    }
    if (model !== null && (typeof model !== "string" || !/^[a-zA-Z0-9._:-]{1,100}$/.test(model))) {
      throw new AiRequestError("AI model identifier is invalid.", "INVALID_MODEL");
    }

    let access;
    try {
      access = await this.projectAuthorization.requireAccess({
        securityContext,
        projectId: projectId.trim(),
        permission: PERMISSIONS.AI_USE
      });
    } catch (error) {
      throw new AiRequestError("AI access is not authorized.", error?.code || "AI_ACCESS_DENIED", 403);
    }

    const userId = access?.userId;
    if (access?.authorized !== true || typeof userId !== "string" || !userId) {
      throw new AiRequestError("AI access could not be verified.", "AI_ACCESS_DENIED", 403);
    }

    let adapter;
    try {
      adapter = this.registry.get(provider);
    } catch {
      throw new AiRequestError("The requested AI provider is unavailable.", "AI_PROVIDER_UNAVAILABLE", 503);
    }

    const requestId = randomUUID();
    let quota;
    try {
      quota = await this.usageStore.consume({
        requestId,
        projectId: projectId.trim(),
        userId,
        inputChars: prompt.length,
        maxRequestsPerDay: this.limits.maxRequestsPerDay
      });
    } catch {
      throw new AiRequestError("AI usage limits could not be verified.", "AI_QUOTA_UNAVAILABLE", 503);
    }
    if (!quota || quota.allowed !== true) {
      throw new AiRequestError("The project AI request allowance has been reached.", "AI_QUOTA_EXCEEDED", 429);
    }

    const controller = new AbortController();
    const propagateAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener("abort", propagateAbort, { once: true });
    let timer;
    let timedOut = false;
    let rejectCancellation;
    const cancellation = new Promise((_, reject) => { rejectCancellation = reject; });
    const onControllerAbort = () => {
      if (!timedOut) {
        rejectCancellation(new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499));
      }
    };
    controller.signal.addEventListener("abort", onControllerAbort, { once: true });
    try {
      if (controller.signal.aborted) {
        throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
      }
      const generation = Promise.resolve().then(() => adapter.generate({
        requestId,
        projectId: projectId.trim(),
        userId,
        prompt,
        model,
        maxOutputChars: this.limits.maxOutputChars,
        signal: controller.signal
      }));
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new AiRequestError("AI provider request timed out.", "AI_PROVIDER_TIMEOUT", 504));
          controller.abort(new Error("AI provider request timed out."));
        }, this.limits.timeoutMs);
        timer.unref?.();
      });
      const result = await Promise.race([generation, timeout, cancellation]);
      if (!result || typeof result.text !== "string") {
        throw new AiRequestError("AI provider returned an invalid response.", "INVALID_AI_RESPONSE", 502);
      }
      if (result.text.length > this.limits.maxOutputChars) {
        throw new AiRequestError("AI provider response exceeded the configured output limit.", "AI_OUTPUT_TOO_LARGE", 502);
      }
      if (signal?.aborted) {
        throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
      }
      if (typeof this.usageStore.recordOutput === "function") {
        try {
          const recorded = await this.usageStore.recordOutput({
            requestId,
            projectId: projectId.trim(),
            outputChars: result.text.length
          });
          if (recorded !== true) {
            throw new Error("AI output usage record was not persisted.");
          }
        } catch {
          throw new AiRequestError("AI usage could not be recorded.", "AI_USAGE_RECORD_FAILED", 503);
        }
      }
      return Object.freeze({
        requestId,
        provider,
        model: typeof result.model === "string" ? result.model : model,
        text: result.text,
        usage: Object.freeze({ inputChars: prompt.length, outputChars: result.text.length })
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
      }
      if (error instanceof AiRequestError) throw error;
      throw new AiRequestError("AI provider request failed.", "AI_PROVIDER_FAILED", 502);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", propagateAbort);
      controller.signal.removeEventListener("abort", onControllerAbort);
    }
  }
}
