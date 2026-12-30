/*
 * BALABASE LOCAL OBJECT STORAGE RUNTIME
 * Explicit local provider construction; no implicit cloud dependency.
 * FOR THE GLORY OF YAHUAH
 */
import { LocalObjectStorageAdapter } from "./local-object-storage-adapter.js";
import { validateObjectStorageProvider } from "./object-storage-provider-contract.js";

export function createLocalObjectStorageRuntime(options = {}) {
  const provider = new LocalObjectStorageAdapter({ directory: options.directory });
  const descriptor = validateObjectStorageProvider(provider, {
    name: "BalaBase Local Object Storage",
    capabilities: provider.capabilities
  });
  let closed = false;
  return Object.freeze({
    provider,
    descriptor,
    async checkConnection() {
      if (closed) return { connected: false };
      return provider.checkConnection();
    },
    async close() {
      if (closed) return false;
      closed = true;
      return true;
    }
  });
}
