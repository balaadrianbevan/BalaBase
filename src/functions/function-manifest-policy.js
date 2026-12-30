/*
 * BALABASE FUNCTION MANIFEST POLICY
 * Validates declarations only; it does not execute user code.
 * FOR THE GLORY OF YAHUAH
 */

const NAME_PATTERN = /^[a-z][a-z0-9-]{1,62}$/;
const ENTRYPOINT_PATTERN = /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.mjs$/;
const RUNTIME = "nodejs22";

export class FunctionManifestError extends Error {
  constructor(message, code = "INVALID_FUNCTION_MANIFEST") {
    super(message);
    this.name = "FunctionManifestError";
    this.code = code;
  }
}

export function validateFunctionManifest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new FunctionManifestError("A plain function manifest object is required.");
  }
  const allowedKeys = new Set(["name", "runtime", "entrypoint", "timeoutMs", "memoryMiB", "maxConcurrency"]);
  if (Reflect.ownKeys(input).some(key => typeof key !== "string" || !allowedKeys.has(key))) {
    throw new FunctionManifestError("The function manifest contains unsupported fields.");
  }
  if (typeof input.name !== "string" || !NAME_PATTERN.test(input.name)) {
    throw new FunctionManifestError("Function name is invalid.");
  }
  if (input.runtime !== RUNTIME) {
    throw new FunctionManifestError("Function runtime is not supported.", "UNSUPPORTED_FUNCTION_RUNTIME");
  }
  if (typeof input.entrypoint !== "string" || !ENTRYPOINT_PATTERN.test(input.entrypoint) ||
      input.entrypoint.split("/").some(part => part === "." || part === "..")) {
    throw new FunctionManifestError("Function entrypoint is invalid.");
  }
  const timeoutMs = input.timeoutMs ?? 1000;
  const memoryMiB = input.memoryMiB ?? 128;
  const maxConcurrency = input.maxConcurrency ?? 1;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000 ||
      !Number.isSafeInteger(memoryMiB) || memoryMiB < 32 || memoryMiB > 512 ||
      !Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 20) {
    throw new FunctionManifestError("Function resource limits are outside the permitted bounds.");
  }
  return Object.freeze({
    name: input.name,
    runtime: RUNTIME,
    entrypoint: input.entrypoint,
    timeoutMs,
    memoryMiB,
    maxConcurrency
  });
}
