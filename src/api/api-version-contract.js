/*
 * BALABASE VERSIONED API CONTRACT
 * FOR THE GLORY OF YAHUAH
 */

const VERSION_PATTERN = /^v([1-9][0-9]*)$/;
const DEFAULT_SUPPORTED = Object.freeze(["v1"]);

export class ApiVersionError extends Error {
  constructor(message, code = "INVALID_API_VERSION") {
    super(message);
    this.name = "ApiVersionError";
    this.code = code;
  }
}

export function parseVersionedApiPath(pathname, supportedVersions = DEFAULT_SUPPORTED) {
  if (typeof pathname !== "string" || !pathname.startsWith("/") || pathname.includes("?") || pathname.includes("#")) {
    throw new ApiVersionError("A valid URL pathname is required.");
  }
  if (!Array.isArray(supportedVersions) || supportedVersions.length === 0 ||
      supportedVersions.some(version => typeof version !== "string" || !VERSION_PATTERN.test(version)) ||
      new Set(supportedVersions).size !== supportedVersions.length) {
    throw new TypeError("Supported API versions are invalid.");
  }

  const segments = pathname.split("/");
  if (segments.length < 4 || segments[1] !== "api") {
    throw new ApiVersionError("A versioned API path is required.");
  }
  const version = segments[2];
  if (!VERSION_PATTERN.test(version)) {
    throw new ApiVersionError("The API version segment is invalid.");
  }
  if (!supportedVersions.includes(version)) {
    throw new ApiVersionError("The requested API version is not supported.", "UNSUPPORTED_API_VERSION");
  }
  const resourcePath = "/" + segments.slice(3).join("/");
  if (resourcePath === "/" || resourcePath.includes("//") || resourcePath.split("/").some(part => part === "." || part === "..")) {
    throw new ApiVersionError("The API resource path is invalid.");
  }
  return Object.freeze({ version, resourcePath });
}
