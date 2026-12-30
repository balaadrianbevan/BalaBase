/*
 * BALABASE VERSIONED API ROUTER
 * FOR THE GLORY OF YAHUAH
 *
 * Maps /api/vN/<resource> onto the existing /api/<resource>
 * handlers without changing their authentication or authorization.
 */
import { parseVersionedApiPath } from "./api-version-contract.js";

export function resolveVersionedApiRequest(pathname, search = "") {
  if (typeof pathname !== "string" || !pathname.startsWith("/api/v")) {
    return null;
  }
  if (typeof search !== "string" || (search !== "" && !search.startsWith("?"))) {
    throw new TypeError("A valid URL query string is required.");
  }
  const parsed = parseVersionedApiPath(pathname);
  return Object.freeze({
    version: parsed.version,
    pathname: `/api${parsed.resourcePath}`,
    requestUrl: `/api${parsed.resourcePath}${search}`
  });
}
