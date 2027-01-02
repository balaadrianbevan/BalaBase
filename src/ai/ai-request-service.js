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
  constructor({ registry, projectAuthorization, usageStore, apiKeys = null, limits = {} } = {}) {
    if (!registry || typeof registry.get !== "function" ||
        !projectAuthorization || typeof projectAuthorization.requireAccess !== "function" ||
        !usageStore || typeof usageStore.consume !== "function") {
      throw new TypeError("AI provider registry, project authorization and atomic usage store are required.");
    }
    this.registry = registry;
    this.projectAuthorization = projectAuthorization;
    this.usageStore = usageStore;
    if (apiKeys !== null && typeof apiKeys.verify !== "function") {
      throw new TypeError("API key verification service is invalid.");
    }
    this.apiKeys = apiKeys;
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

  async generate({ securityContext, apiKeyToken = null, projectId = null, accountId = null, provider, prompt, messages = null, model = null, signal = null, onChunk = null } = {}) {
    if (signal !== null && (!signal || typeof signal.aborted !== "boolean" ||
        typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function")) {
      throw new AiRequestError("AI cancellation signal is invalid.", "INVALID_AI_SIGNAL");
    }
    if (signal?.aborted) {
      throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
    }
    const personalAccountId = accountId === null ? null : accountId;
    if (personalAccountId !== null) {
      if (typeof personalAccountId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(personalAccountId) ||
          projectId !== null || apiKeyToken !== null) {
        throw new AiRequestError("A valid personal account scope is required.", "INVALID_ACCOUNT_SCOPE");
      }
    } else if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) {
      throw new AiRequestError("A valid project ID is required.", "INVALID_PROJECT_ID");
    }
    // Account-scoped quota is isolated from projects and never sent upstream.
    const quotaProjectId = personalAccountId === null ? projectId.trim() : "account-" + personalAccountId;
    if (typeof provider !== "string" || !PROVIDER_NAME.test(provider)) {
      throw new AiRequestError("AI provider name is invalid.", "INVALID_PROVIDER");
    }
    let conversation;
    if (messages !== null) {
      if (!Array.isArray(messages) || messages.length < 1 || messages.length > 12 ||
          messages.some(message => !message || typeof message !== "object" ||
            !["system", "user", "assistant"].includes(message.role) ||
            typeof message.content !== "string" || !message.content.trim())) {
        throw new AiRequestError("AI conversation messages are invalid.", "INVALID_AI_MESSAGES");
      }
      conversation = messages.map(message => Object.freeze({ role: message.role, content: message.content }));
    } else if (typeof prompt === "string" && prompt.trim()) {
      if (prompt.length > this.limits.maxInputChars) {
        throw new AiRequestError("Prompt is empty or exceeds the configured input limit.", "INVALID_PROMPT", 413);
      }
      conversation = [Object.freeze({ role: "user", content: prompt })];
    } else {
      throw new AiRequestError("Prompt or conversation messages are required.", "INVALID_PROMPT");
    }
    const inputChars = conversation.reduce((total, message) => total + message.content.length, 0);
    if (inputChars > this.limits.maxInputChars) {
      throw new AiRequestError("AI conversation exceeds the configured input limit.", "INVALID_AI_MESSAGES", 413);
    }
    const normalizedPrompt = conversation.filter(message => message.role === "user").at(-1)?.content || conversation.at(-1).content;
    if (model !== null && (typeof model !== "string" || !/^[a-zA-Z0-9._:-]{1,100}$/.test(model))) {
      throw new AiRequestError("AI model identifier is invalid.", "INVALID_MODEL");
    }

    let userId;
    let verifiedApiKey = null;
    if (personalAccountId !== null) {
      userId = personalAccountId;
    } else if (apiKeyToken !== null) {
      if (typeof apiKeyToken !== "string" || !this.apiKeys) {
        throw new AiRequestError("A valid project API key is required.", "INVALID_API_KEY", 401);
      }
      try {
        verifiedApiKey = this.apiKeys.verify(apiKeyToken, { projectId: projectId.trim(), requiredScope: "ai:use" });
      } catch {
        throw new AiRequestError("API key verification is temporarily unavailable.", "API_KEY_VERIFICATION_UNAVAILABLE", 503);
      }
      if (!verifiedApiKey) {
        throw new AiRequestError("Invalid, expired, revoked, or insufficient API key.", "INVALID_API_KEY", 401);
      }
      const projectStore = this.projectAuthorization.projectStore;
      if (!projectStore || typeof projectStore.getProject !== "function") {
        throw new AiRequestError("Project ownership could not be verified.", "PROJECT_LOOKUP_UNAVAILABLE", 503);
      }
      let project;
      try { project = await projectStore.getProject(projectId.trim()); }
      catch { throw new AiRequestError("Project ownership could not be verified.", "PROJECT_LOOKUP_UNAVAILABLE", 503); }
      if (!project || typeof project.owner_user_id !== "string" || !project.owner_user_id) {
        throw new AiRequestError("Project not found.", "PROJECT_NOT_FOUND", 404);
      }
      userId = project.owner_user_id;
    } else {
      let access;
      try {
        access = await this.projectAuthorization.requireAccess({
          securityContext, projectId: projectId.trim(), permission: PERMISSIONS.AI_USE
        });
      } catch (error) {
        throw new AiRequestError("AI access is not authorized.", error?.code || "AI_ACCESS_DENIED", 403);
      }
      userId = access?.userId;
      if (access?.authorized !== true || typeof userId !== "string" || !userId) {
        throw new AiRequestError("AI access could not be verified.", "AI_ACCESS_DENIED", 403);
      }
    }

    let adapter;
    try {
      adapter = this.registry.get(provider);
    } catch {
      throw new AiRequestError("The requested AI provider is unavailable.", "AI_PROVIDER_UNAVAILABLE", 503);
    }

    // Authorization and provider lookup may be asynchronous. Recheck the
    // caller's signal immediately before consuming the request allowance so
    // a cancellation during those steps does not spend project quota.
    if (signal?.aborted) {
      throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
    }

    const requestId = randomUUID();
    let quota;
    try {
      quota = personalAccountId !== null
        ? await this.usageStore.consumeAccount({ requestId, accountId: personalAccountId, inputChars, maxRequestsPerDay: this.limits.maxRequestsPerDay })
        : await this.usageStore.consume({ requestId, projectId: quotaProjectId, userId, inputChars, maxRequestsPerDay: this.limits.maxRequestsPerDay });
    } catch {
      throw new AiRequestError("AI usage limits could not be verified.", "AI_QUOTA_UNAVAILABLE", 503);
    }
    if (!quota || quota.allowed !== true) {
      throw new AiRequestError("The AI request allowance has been reached.", "AI_QUOTA_EXCEEDED", 429);
    }
    if (verifiedApiKey) {
      try {
        this.apiKeys.recordUsage?.({
          keyId: verifiedApiKey.keyId, projectId: projectId.trim(),
          method: "POST", route: `/api/ai/projects/${projectId.trim()}/generate`
        });
      } catch {
        throw new AiRequestError("API key usage could not be recorded.", "API_KEY_USAGE_UNAVAILABLE", 503);
      }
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
      const generation = Promise.resolve().then(async () => {
        const providerInput = {
          requestId,
          projectId: personalAccountId === null ? projectId.trim() : null,
          userId,
          prompt: normalizedPrompt,
          messages: conversation,
          model,
          maxOutputChars: this.limits.maxOutputChars,
          signal: controller.signal
        };
        if (typeof onChunk === "function" && typeof adapter.stream === "function") {
          let text = "";
          for await (const chunk of adapter.stream(providerInput)) {
            if (controller.signal.aborted) throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
            if (typeof chunk !== "string" || !chunk) continue;
            text += chunk;
            if (text.length > this.limits.maxOutputChars) {
              throw new AiRequestError("AI provider response exceeded the configured output limit.", "AI_OUTPUT_TOO_LARGE", 502);
            }
            onChunk(chunk);
          }
          return { text, model };
        }
        return adapter.generate(providerInput);
      });
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new AiRequestError("AI provider request timed out.", "AI_PROVIDER_TIMEOUT", 504));
          controller.abort(new Error("AI provider request timed out."));
        }, this.limits.timeoutMs);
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
          const recorded = personalAccountId !== null
            ? await this.usageStore.recordAccountOutput({ requestId, accountId: personalAccountId, outputChars: result.text.length })
            : await this.usageStore.recordOutput({ requestId, projectId: quotaProjectId, outputChars: result.text.length });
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
        usage: Object.freeze({ inputChars, outputChars: result.text.length })
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new AiRequestError("AI request was cancelled.", "AI_REQUEST_CANCELLED", 499);
      }
      if (error instanceof AiRequestError) throw error;
      const failure = new AiRequestError(
        "AI provider request failed.",
        typeof error?.code === "string" ? error.code : "AI_PROVIDER_FAILED",
        Number.isInteger(error?.status) ? error.status : 502
      );
      failure.requestId = requestId;
      failure.upstreamStatus = Number.isInteger(error?.upstreamStatus) ? error.upstreamStatus : null;
      throw failure;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", propagateAbort);
      controller.signal.removeEventListener("abort", onControllerAbort);
    }
  }
}
