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
  const resourceSegments = segments.slice(3);
  if (resourceSegments.length === 0 || resourceSegments.some(part => part.length === 0)) {
    throw new ApiVersionError("The API resource path is invalid.");
  }

  // Validate decoded segments before forwarding the path to an existing
  // handler. Encoded separators and dot segments must not bypass routing
  // boundaries; malformed escapes fail closed.
  for (const segment of resourceSegments) {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new ApiVersionError("The API resource path contains malformed encoding.");
    }
    if (decoded === "." || decoded === ".." ||
        decoded.includes("/") || decoded.includes("\\") ||
        decoded.includes("%") || /[\\u0000-\\u001f\\u007f]/.test(decoded)) {
      throw new ApiVersionError("The API resource path is invalid.");
    }
  }

  const resourcePath = "/" + resourceSegments.join("/");
  return Object.freeze({ version, resourcePath });
}
