/*
 * BALABASE PERSISTENT STORAGE CONFIGURATION POLICY
 * Verifies that configured data paths are contained by an operator-selected
 * persistent data directory. This is a path-policy check only: it cannot
 * prove that the directory is backed by durable infrastructure.
 * FOR THE GLORY OF YAHUAH
 */
import { isAbsolute, relative, resolve, sep } from "node:path";

const NAME_PATTERN = /^[a-z][A-Za-z0-9._-]{0,63}$/;

export function assessPersistentStorageConfiguration({
  directory,
  required = false,
  paths = {}
} = {}) {
  if (typeof required !== "boolean") {
    throw new TypeError("Persistent storage required setting must be boolean.");
  }
  if (directory !== undefined && directory !== null &&
      (typeof directory !== "string" || !directory.trim() || directory.includes("\0"))) {
    throw new TypeError("Persistent data directory must be a non-empty path.");
  }
  if (!paths || typeof paths !== "object" || Array.isArray(paths)) {
    throw new TypeError("Persistent data paths must be an object.");
  }

  const entries = Object.entries(paths);
  for (const [name, path] of entries) {
    if (!NAME_PATTERN.test(name) || typeof path !== "string" ||
        !path.trim() || path.includes("\0")) {
      throw new TypeError("Persistent data path entries are invalid.");
    }
  }

  if (!directory) {
    return Object.freeze({
      required,
      configured: false,
      status: "unconfigured",
      mountVerified: false,
      pathCount: entries.length,
      outsidePathCount: 0,
      outsidePaths: Object.freeze([]),
      unclassifiedPathCount: entries.length,
      unclassifiedPaths: Object.freeze(entries.map(([name]) => name)),
      reason: "BALABASE_PERSISTENT_DATA_DIRECTORY is not configured."
    });
  }

  const root = resolve(directory);
  const outsidePaths = entries
    .filter(([, path]) => {
      const candidate = resolve(path);
      const fromRoot = relative(root, candidate);
      return fromRoot === ".." ||
        fromRoot.startsWith(`..${sep}`) ||
        isAbsolute(fromRoot);
    })
    .map(([name]) => name);

  // An empty path map is not evidence that platform data is protected.
  const configured = entries.length > 0 && outsidePaths.length === 0;
  return Object.freeze({
    required,
    configured,
    status: configured ? "paths-configured" : "misconfigured",
    mountVerified: false,
    pathCount: entries.length,
    outsidePathCount: outsidePaths.length,
    outsidePaths: Object.freeze(outsidePaths),
    unclassifiedPathCount: 0,
    unclassifiedPaths: Object.freeze([]),
    reason: configured
      ? "All configured data paths are within the declared persistent data directory; the underlying mount is not verified."
      : entries.length === 0
        ? "No data paths were supplied, so persistent storage cannot be assessed."
        : "One or more data paths are outside the declared persistent data directory."
  });
}
