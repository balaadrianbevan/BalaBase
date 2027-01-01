/*
 * BALABASE AI PROVIDER REGISTRY
 * Providers remain disabled until explicitly enabled.
 * FOR THE GLORY OF YAHUAH
 */

const PROVIDER_NAME = /^[a-z][a-z0-9._-]{0,63}$/;

export class AiProviderRegistryError extends Error {
  constructor(message, code = "AI_PROVIDER_REGISTRY_ERROR") {
    super(message);
    this.name = "AiProviderRegistryError";
    this.code = code;
  }
}

export class AiProviderRegistry {
  #providers = new Map();

  register(name, adapter, options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new AiProviderRegistryError("AI provider options are invalid.", "INVALID_PROVIDER_OPTIONS");
    }
    if (typeof name !== "string" || !PROVIDER_NAME.test(name)) {
      throw new AiProviderRegistryError("AI provider name is invalid.", "INVALID_PROVIDER_NAME");
    }
    if (!adapter || typeof adapter !== "object" ||
        typeof adapter.generate !== "function" ||
        typeof adapter.checkHealth !== "function") {
      throw new AiProviderRegistryError("AI provider adapter contract is invalid.", "INVALID_PROVIDER_ADAPTER");
    }
    if (this.#providers.has(name)) {
      throw new AiProviderRegistryError("AI provider is already registered.", "DUPLICATE_PROVIDER");
    }
    if (Reflect.ownKeys(options).some(key => key !== "enabled")) {
      throw new AiProviderRegistryError("AI provider options contain unsupported fields.", "INVALID_PROVIDER_OPTIONS");
    }
    if (typeof options.enabled !== "undefined" && typeof options.enabled !== "boolean") {
      throw new AiProviderRegistryError("AI provider enabled flag must be boolean.", "INVALID_PROVIDER_STATE");
    }
    const registration = Symbol(name);
    const entry = Object.freeze({ adapter, enabled: options.enabled === true, registration });
    this.#providers.set(name, entry);
    let registered = true;
    return () => {
      if (!registered) return false;
      registered = false;
      // A stale unregister callback must never remove a later registration,
      // even when the same adapter instance is registered again.
      if (this.#providers.get(name)?.registration !== registration) return false;
      return this.#providers.delete(name);
    };
  }

  get(name) {
    const entry = this.#providers.get(name);
    if (!entry || !entry.enabled) {
      throw new AiProviderRegistryError("AI provider is unavailable.", "AI_PROVIDER_UNAVAILABLE");
    }
    return entry.adapter;
  }

  setEnabled(name, enabled) {
    if (typeof enabled !== "boolean") {
      throw new AiProviderRegistryError("AI provider enabled flag must be boolean.", "INVALID_PROVIDER_STATE");
    }
    const entry = this.#providers.get(name);
    if (!entry) {
      throw new AiProviderRegistryError("AI provider is unavailable.", "AI_PROVIDER_UNAVAILABLE");
    }
    this.#providers.set(name, Object.freeze({
      adapter: entry.adapter,
      enabled,
      registration: entry.registration
    }));
  }

  list() {
    return [...this.#providers.entries()].map(([name, entry]) =>
      Object.freeze({ name, enabled: entry.enabled })
    );
  }
}
