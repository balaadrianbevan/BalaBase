import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export async function loadPostgreSQLRateLimitPool({
  modulePath = null,
  connectionString = null
} = {}) {
  const hasModule = typeof modulePath === "string" && modulePath.trim().length > 0;
  const hasConnection = typeof connectionString === "string" && connectionString.trim().length > 0;

  if (!hasModule && !hasConnection) return null;
  if (!hasModule || !hasConnection) {
    throw new Error(
      "PostgreSQL rate limiting requires both a trusted pool module and a connection string."
    );
  }
  if (!isAbsolute(modulePath)) {
    throw new TypeError("The PostgreSQL pool module path must be absolute.");
  }

  let loaded;
  try {
    loaded = await import(pathToFileURL(modulePath).href);
  } catch {
    throw new Error("The configured PostgreSQL pool module could not be loaded.");
  }
  if (typeof loaded.createPool !== "function") {
    throw new TypeError("The PostgreSQL pool module must export createPool().");
  }

  let pool;
  try {
    pool = await loaded.createPool({ connectionString });
  } catch {
    throw new Error("The configured PostgreSQL rate-limit pool could not be initialized.");
  }
  if (!pool || typeof pool.query !== "function") {
    if (typeof pool?.end === "function") {
      try { await pool.end(); } catch {}
    }
    throw new TypeError("The PostgreSQL pool module returned an invalid query pool.");
  }
  return pool;
}
