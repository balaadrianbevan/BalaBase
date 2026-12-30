import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export async function loadSecurityAuditAnchorProvider({ modulePath = null } = {}) {
  if (modulePath === null || modulePath === undefined || modulePath === "") return null;
  if (typeof modulePath !== "string" || !modulePath.trim() || !isAbsolute(modulePath)) {
    throw new TypeError("The security audit anchor module path must be an absolute path.");
  }

  let loaded;
  try {
    loaded = await import(pathToFileURL(modulePath).href);
  } catch {
    throw new Error("The configured security audit anchor module could not be loaded.");
  }
  if (typeof loaded.createSecurityAuditAnchorStore !== "function") {
    throw new TypeError("The security audit anchor module must export createSecurityAuditAnchorStore().");
  }

  let store;
  try {
    store = await loaded.createSecurityAuditAnchorStore();
  } catch {
    throw new Error("The configured security audit anchor provider could not be initialized.");
  }
  const methods = [
    "appendImmutableAnchor",
    "getImmutableAnchor",
    "getLatestImmutableAnchor"
  ];
  if (!store || typeof store !== "object" || methods.some(method => typeof store[method] !== "function")) {
    try { await store?.close?.(); } catch {}
    throw new TypeError("The security audit anchor provider does not implement the immutable store contract.");
  }
  return store;
}
