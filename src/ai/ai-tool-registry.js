/*
 * BALABASE AI TOOL REGISTRY
 * Explicitly registered, permission-checked and audited platform capabilities.
 * Tool code is supplied by trusted server modules; model output is never executed.
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";

const TOOL_NAME = /^[a-z][a-z0-9._-]{0,79}$/;
const PERMISSION = /^[a-z][a-z0-9:._-]{0,99}$/;
const RISKS = new Set(["read", "write", "destructive"]);
const MAX_INPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;

export class AiToolRegistryError extends Error {
  constructor(message, code = "AI_TOOL_ERROR", status = 400) {
    super(message);
    this.name = "AiToolRegistryError";
    this.code = code;
    this.status = status;
  }
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validateSchema(schema) {
  if (!plainObject(schema) || schema.type !== "object" || !plainObject(schema.properties) ||
      (schema.additionalProperties !== false && schema.additionalProperties !== undefined)) {
    throw new AiToolRegistryError("Tool input schema must be a closed object schema.", "INVALID_TOOL_SCHEMA");
  }
  const keys = Object.keys(schema.properties);
  if (keys.length > 32 || keys.some(key => !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key))) {
    throw new AiToolRegistryError("Tool input schema properties are invalid.", "INVALID_TOOL_SCHEMA");
  }
  const required = schema.required ?? [];
  if (!Array.isArray(required) || required.some(key => !keys.includes(key)) ||
      new Set(required).size !== required.length) {
    throw new AiToolRegistryError("Tool input schema required fields are invalid.", "INVALID_TOOL_SCHEMA");
  }
  for (const [key, rule] of Object.entries(schema.properties)) {
    if (!plainObject(rule) || !["string", "number", "integer", "boolean"].includes(rule.type)) {
      throw new AiToolRegistryError(`Tool input property ${key} has an unsupported type.`, "INVALID_TOOL_SCHEMA");
    }
    if (rule.enum !== undefined && (!Array.isArray(rule.enum) || rule.enum.length < 1 ||
        rule.enum.length > 50 || rule.enum.some(value => typeof value !== rule.type))) {
      throw new AiToolRegistryError(`Tool input property ${key} has an invalid enum.`, "INVALID_TOOL_SCHEMA");
    }
    if (rule.type === "string" && ((rule.maxLength !== undefined &&
        (!Number.isSafeInteger(rule.maxLength) || rule.maxLength < 0 || rule.maxLength > 12000)) ||
        (rule.minLength !== undefined && (!Number.isSafeInteger(rule.minLength) || rule.minLength < 0)))) {
      throw new AiToolRegistryError(`Tool input property ${key} has invalid string bounds.`, "INVALID_TOOL_SCHEMA");
    }
  }
  return Object.freeze({
    type: "object",
    properties: Object.freeze(Object.fromEntries(Object.entries(schema.properties).map(([key, rule]) =>
      [key, Object.freeze({ ...rule })]))),
    required: Object.freeze([...required]),
    additionalProperties: false
  });
}

function validateInput(schema, input) {
  if (!plainObject(input)) {
    throw new AiToolRegistryError("Tool input must be a JSON object.", "INVALID_TOOL_INPUT");
  }
  let encoded;
  try { encoded = JSON.stringify(input); } catch {
    throw new AiToolRegistryError("Tool input is not valid JSON data.", "INVALID_TOOL_INPUT");
  }
  if (Buffer.byteLength(encoded, "utf8") > MAX_INPUT_BYTES) {
    throw new AiToolRegistryError("Tool input exceeds the size limit.", "TOOL_INPUT_TOO_LARGE", 413);
  }
  for (const key of Object.keys(input)) {
    const rule = schema.properties[key];
    if (!rule) throw new AiToolRegistryError("Tool input contains an unsupported field.", "INVALID_TOOL_INPUT");
    const value = input[key];
    const validType = rule.type === "integer" ? Number.isSafeInteger(value)
      : rule.type === "number" ? typeof value === "number" && Number.isFinite(value)
      : typeof value === rule.type;
    if (!validType || (rule.enum && !rule.enum.includes(value)) ||
        (rule.type === "string" && ((rule.minLength !== undefined && value.length < rule.minLength) ||
          (rule.maxLength !== undefined && value.length > rule.maxLength)))) {
      throw new AiToolRegistryError(`Tool input field ${key} is invalid.`, "INVALID_TOOL_INPUT");
    }
  }
  if (schema.required.some(key => !Object.prototype.hasOwnProperty.call(input, key))) {
    throw new AiToolRegistryError("A required tool input field is missing.", "INVALID_TOOL_INPUT");
  }
}

export class AiToolRegistry {
  #tools = new Map();

  constructor({ authorize, audit, verifyConfirmation, timeoutMs = 10000 } = {}) {
    if (typeof authorize !== "function" || typeof audit !== "function" || typeof verifyConfirmation !== "function" ||
        !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) {
      throw new TypeError("AI tool authorization, audit and timeout configuration are required.");
    }
    this.authorize = authorize;
    this.audit = audit;
    this.verifyConfirmation = verifyConfirmation;
    this.timeoutMs = timeoutMs;
  }

  register(definition) {
    if (!plainObject(definition) || !TOOL_NAME.test(definition.name || "") ||
        typeof definition.description !== "string" || !definition.description.trim() ||
        definition.description.length > 500 || !PERMISSION.test(definition.permission || "") ||
        !RISKS.has(definition.risk) || typeof definition.execute !== "function" ||
        (definition.requiresConfirmation !== undefined && typeof definition.requiresConfirmation !== "boolean")) {
      throw new AiToolRegistryError("AI tool definition is invalid.", "INVALID_TOOL_DEFINITION");
    }
    if (this.#tools.has(definition.name)) {
      throw new AiToolRegistryError("AI tool is already registered.", "DUPLICATE_AI_TOOL", 409);
    }
    const inputSchema = validateSchema(definition.inputSchema);
    const entry = Object.freeze({
      name: definition.name,
      description: definition.description.trim(),
      permission: definition.permission,
      risk: definition.risk,
      requiresConfirmation: definition.requiresConfirmation === true || definition.risk !== "read",
      inputSchema,
      execute: definition.execute
    });
    this.#tools.set(entry.name, entry);
    return () => this.#tools.delete(entry.name);
  }

  describe({ include } = {}) {
    const allow = include === undefined ? null : new Set(include);
    return [...this.#tools.values()]
      .filter(tool => !allow || allow.has(tool.name))
      .map(({ name, description, permission, risk, requiresConfirmation, inputSchema }) =>
        Object.freeze({ name, description, permission, risk, requiresConfirmation, inputSchema }));
  }

  get(name) {
    const tool = this.#tools.get(name);
    if (!tool) throw new AiToolRegistryError("AI tool is unavailable.", "AI_TOOL_UNAVAILABLE", 404);
    return tool;
  }

  async execute({ name, input, securityContext, projectId = null, accountId = null,
    confirmationToken = null, signal = null } = {}) {
    const tool = this.get(name);
    if (signal !== null && (!signal || typeof signal.aborted !== "boolean" ||
        typeof signal.addEventListener !== "function")) {
      throw new AiToolRegistryError("Tool cancellation signal is invalid.", "INVALID_TOOL_SIGNAL");
    }
    if (signal?.aborted) throw new AiToolRegistryError("Tool execution was cancelled.", "TOOL_CANCELLED", 499);
    const hasAccountScope = typeof accountId === "string" && accountId.length > 0;
    const hasProjectScope = typeof projectId === "string" && projectId.trim().length > 0;
    if (hasAccountScope === hasProjectScope ||
        (hasAccountScope && !/^[A-Za-z0-9_-]{1,100}$/.test(accountId)) ||
        (hasProjectScope && (projectId !== projectId.trim() || projectId.length > 128))) {
      throw new AiToolRegistryError("Exactly one valid account or project scope is required.", "INVALID_TOOL_SCOPE", 401);
    }
    validateInput(tool.inputSchema, input);
    let access;
    try {
      access = await this.authorize({
        securityContext, accountId, projectId,
        permission: tool.permission, tool: tool.name
      });
    } catch {
      throw new AiToolRegistryError("AI tool access is not authorized.", "AI_TOOL_ACCESS_DENIED", 403);
    }
    if (!access || access.authorized !== true ||
        (typeof access.userId !== "string" || !access.userId)) {
      throw new AiToolRegistryError("AI tool access is not authorized.", "AI_TOOL_ACCESS_DENIED", 403);
    }
    if (signal?.aborted) throw new AiToolRegistryError("Tool execution was cancelled.", "TOOL_CANCELLED", 499);
    if (tool.requiresConfirmation) {
      if (typeof confirmationToken !== "string" || confirmationToken.length < 24 || confirmationToken.length > 512) {
        throw new AiToolRegistryError("This action requires a valid user confirmation.", "TOOL_CONFIRMATION_REQUIRED", 409);
      }
      let confirmed = false;
      try {
        confirmed = await this.verifyConfirmation({
          token: confirmationToken,
          userId: access.userId,
          scope: hasAccountScope ? { type: "account", id: accountId } : { type: "project", id: projectId },
          tool: tool.name,
          inputHash: createHash("sha256").update(JSON.stringify(input)).digest("hex")

        }) === true;
      } catch {}
      if (!confirmed) {
        throw new AiToolRegistryError("This action requires a valid user confirmation.", "TOOL_CONFIRMATION_REQUIRED", 409);
      }
    }
    if (signal?.aborted) throw new AiToolRegistryError("Tool execution was cancelled.", "TOOL_CANCELLED", 499);

    const auditBase = Object.freeze({
      tool: tool.name,
      userId: access.userId,
      projectId: typeof projectId === "string" ? projectId : null,
      risk: tool.risk
    });
    try {
      await this.audit({ ...auditBase, event: "started" });
    } catch {
      throw new AiToolRegistryError("AI tool audit is unavailable; execution was blocked.", "TOOL_AUDIT_UNAVAILABLE", 503);
    }

    const controller = new AbortController();
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    const propagateAbort = () => {
      controller.abort(signal?.reason);
      rejectAbort(new AiToolRegistryError("Tool execution was cancelled.", "TOOL_CANCELLED", 499));
    };
    signal?.addEventListener("abort", propagateAbort, { once: true });
    let rejectTimeout;
    const timeout = new Promise((_, reject) => { rejectTimeout = reject; });
    const timer = setTimeout(() => {
      controller.abort(new Error("Tool execution timed out."));
      rejectTimeout(new AiToolRegistryError("AI tool execution timed out.", "TOOL_TIMEOUT", 504));
    }, this.timeoutMs);
    try {
      const execution = Promise.resolve().then(() => tool.execute(Object.freeze({
        input: Object.freeze({ ...input }),
        userId: access.userId,
        projectId: typeof projectId === "string" ? projectId : null,
        securityContext,
        signal: controller.signal
      })));
      const result = await Promise.race([execution, aborted, timeout]);
      let encoded;
      try { encoded = JSON.stringify(result); } catch {
        throw new AiToolRegistryError("AI tool returned an invalid result.", "INVALID_TOOL_RESULT", 502);
      }
      if (encoded === undefined || Buffer.byteLength(encoded, "utf8") > MAX_OUTPUT_BYTES) {
        throw new AiToolRegistryError("AI tool result exceeds the size limit.", "TOOL_RESULT_TOO_LARGE", 502);
      }
      await this.audit({ ...auditBase, event: "completed" });
      return Object.freeze({ name: tool.name, result });
    } catch (error) {
      const safeError = error instanceof AiToolRegistryError ? error : null;
      try {
        await this.audit({ ...auditBase, event: "failed", code: safeError?.code || "TOOL_EXECUTION_FAILED" });
      } catch {}
      if (safeError) throw safeError;
      if (controller.signal.aborted && !signal?.aborted) {
        throw new AiToolRegistryError("AI tool execution timed out.", "TOOL_TIMEOUT", 504);
      }
      throw new AiToolRegistryError("AI tool execution failed.", "TOOL_EXECUTION_FAILED", 502);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", propagateAbort);
    }
  }
}
