import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

const DELIVERY_METHODS = [
  "sendEmailVerification",
  "sendPasswordReset",
  "sendSecurityNotification"
];

export async function loadEmailDeliveryProvider({ modulePath = null } = {}) {
  if (modulePath === null || modulePath === undefined || modulePath === "") {
    return null;
  }
  if (typeof modulePath !== "string" || !modulePath.trim() || !isAbsolute(modulePath)) {
    throw new TypeError("The email delivery module path must be an absolute path.");
  }

  let loaded;
  try {
    loaded = await import(pathToFileURL(modulePath).href);
  } catch {
    throw new Error("The configured email delivery module could not be loaded.");
  }
  if (typeof loaded.createEmailDelivery !== "function") {
    throw new TypeError("The email delivery module must export createEmailDelivery().");
  }

  let delivery;
  try {
    delivery = await loaded.createEmailDelivery();
  } catch {
    throw new Error("The configured email delivery provider could not be initialized.");
  }
  if (!delivery || typeof delivery !== "object" ||
      !DELIVERY_METHODS.some(method => typeof delivery[method] === "function")) {
    try { await delivery?.close?.(); } catch {}
    throw new TypeError("The email delivery module returned no supported delivery methods.");
  }
  return delivery;
}
