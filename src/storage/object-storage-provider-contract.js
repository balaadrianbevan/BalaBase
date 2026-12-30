/*
 * BALABASE OBJECT STORAGE PROVIDER CONTRACT
 * Provider-neutral contract for project file and backup objects.
 * FOR THE GLORY OF YAHUAH
 */

const REQUIRED_METHODS = Object.freeze([
  "putObject",
  "getObject",
  "headObject",
  "deleteObject",
  "listObjects"
]);

const CAPABILITIES = Object.freeze([
  "conditionalCreate",
  "immutableRetention",
  "versionedObjects",
  "sha256Checksums"
]);

export class ObjectStorageContractError extends Error {
  constructor(message, code = "INVALID_OBJECT_STORAGE_PROVIDER") {
    super(message);
    this.name = "ObjectStorageContractError";
    this.code = code;
  }
}

export function normalizeObjectKey(key) {
  if (typeof key !== "string" || key.length < 1 || key.length > 1024 ||
      key.startsWith("/") || key.includes("\\") || /[%\u0000-\u001f\u007f]/.test(key)) {
    throw new ObjectStorageContractError("Object key is invalid.", "INVALID_OBJECT_KEY");
  }
  const segments = key.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === "..")) {
    throw new ObjectStorageContractError("Object key path is invalid.", "INVALID_OBJECT_KEY");
  }
  return key;
}

export function validateObjectStorageProvider(provider, options = {}) {
  if (!provider || typeof provider !== "object" || Array.isArray(provider)) {
    throw new ObjectStorageContractError("An object storage provider is required.");
  }
  const missing = REQUIRED_METHODS.filter(method => typeof provider[method] !== "function");
  if (missing.length) {
    throw new ObjectStorageContractError(
      `Object storage provider is missing methods: ${missing.join(", ")}`,
      "MISSING_OBJECT_STORAGE_METHODS"
    );
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ObjectStorageContractError("Object storage metadata is invalid.");
  }
  const name = options.name ?? provider.constructor?.name ?? "Unknown Object Storage Provider";
  if (typeof name !== "string" || !name.trim() || name.length > 128) {
    throw new ObjectStorageContractError("Object storage provider name is invalid.");
  }
  const declared = options.capabilities ?? {};
  if (!declared || typeof declared !== "object" || Array.isArray(declared) ||
      Object.keys(declared).some(key => !CAPABILITIES.includes(key)) ||
      Object.values(declared).some(value => typeof value !== "boolean")) {
    throw new ObjectStorageContractError("Object storage capabilities are invalid.");
  }
  const capabilities = Object.freeze(Object.fromEntries(
    CAPABILITIES.map(capability => [capability, declared[capability] === true])
  ));
  return Object.freeze({ name: name.trim(), capabilities });
}
