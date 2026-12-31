import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export async function loadPhoneVerificationProvider({ modulePath = null } = {}) {
  if (modulePath === null || modulePath === undefined || modulePath === "") return null;
  if (typeof modulePath !== "string" || !modulePath.trim() || !isAbsolute(modulePath)) throw new TypeError("The phone delivery module path must be an absolute path.");
  let loaded;
  try { loaded = await import(pathToFileURL(modulePath).href); }
  catch { throw new Error("The configured phone delivery module could not be loaded."); }
  if (typeof loaded.createPhoneDelivery !== "function") throw new TypeError("The phone delivery module must export createPhoneDelivery().");
  let delivery;
  try { delivery = await loaded.createPhoneDelivery(); }
  catch { throw new Error("The configured phone delivery provider could not be initialized."); }
  if (!delivery || typeof delivery.sendPhoneVerification !== "function") {
    try { await delivery?.close?.(); } catch {}
    throw new TypeError("The phone delivery module must provide sendPhoneVerification().");
  }
  return delivery;
}
