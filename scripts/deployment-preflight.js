import process from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PATH_KEYS = [
  "BALABASE_DATABASE_PATH",
  "BALABASE_PROJECTS_PATH",
  "BALABASE_FILES_DATABASE_PATH",
  "BALABASE_FILES_STORAGE_PATH",
  "BALABASE_FILE_QUOTAS_DATABASE_PATH",
  "BALABASE_MIGRATION_RECOVERY_AUDIT_PATH",
  "BALABASE_MIGRATION_HISTORY_PATH"
];

export function validateDeploymentEnvironment(env = process.env, runtimeVersion = process.versions.node) {
  const errors = [];
  const version = String(runtimeVersion).split(".").map(Number);

  if (
    version.length < 3 ||
    !version.every(Number.isInteger) ||
    version[0] < 22 ||
    (version[0] === 22 && version[1] < 13)
  ) {
    errors.push("Node.js 22.13.0 or newer is required.");
  }

  if (env.NODE_ENV !== "production") {
    errors.push("NODE_ENV must be set to production for the production preflight.");
  }

  const origin = env.BALABASE_ALLOWED_ORIGIN;

  if (typeof origin !== "string" || !origin.trim()) {
    errors.push("BALABASE_ALLOWED_ORIGIN is required.");
  } else {
    try {
      const parsed = new URL(origin);

      if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        parsed.pathname !== "/" ||
        parsed.search ||
        parsed.hash
      ) {
        errors.push("BALABASE_ALLOWED_ORIGIN must be an HTTPS origin without credentials, path, query, or fragment.");
      }
    } catch {
      errors.push("BALABASE_ALLOWED_ORIGIN must be a valid HTTPS origin.");
    }
  }

  const portValue = env.PORT || "3000";
  const port = Number(portValue);

  if (
    (typeof portValue === "string" && !/^\\d+$/.test(portValue)) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    errors.push("PORT must be an integer between 1 and 65535.");
  }

  if (
    env.HOST !== undefined &&
    (typeof env.HOST !== "string" || !env.HOST.trim() || /\\s/.test(env.HOST))
  ) {
    errors.push("HOST must be a non-empty hostname or IP address without whitespace.");
  }

  for (const key of PATH_KEYS) {
    const value = env[key];

    if (value !== undefined && (typeof value !== "string" || !value.trim() || value.includes("\\0"))) {
      errors.push(`${key} must be a non-empty filesystem path without null bytes.`);
    }
  }

  const migrationRequested = Boolean(
    env.BALABASE_MIGRATION_SHARDS ||
    env.BALABASE_MIGRATION_SOURCE_SHARD_ID ||
    env.BALABASE_MIGRATION_HISTORY_PATH
  );

  if (migrationRequested) {
    const shardsValue = env.BALABASE_MIGRATION_SHARDS;
    const sourceId = env.BALABASE_MIGRATION_SOURCE_SHARD_ID;

    if (
      typeof shardsValue !== "string" ||
      !shardsValue.trim() ||
      typeof sourceId !== "string" ||
      !sourceId.trim()
    ) {
      errors.push("Shard migration configuration is partial; provide shard configuration and source shard ID together.");
    } else {
      try {
        const shards = JSON.parse(shardsValue);

        if (!Array.isArray(shards) || shards.length === 0) {
          errors.push("BALABASE_MIGRATION_SHARDS must be a non-empty JSON array.");
        }
      } catch {
        errors.push("BALABASE_MIGRATION_SHARDS must contain valid JSON.");
      }
    }
  }

  return Object.freeze({
    valid: errors.length === 0,
    errors: Object.freeze(errors)
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const result = validateDeploymentEnvironment();

  if (!result.valid) {
    for (const error of result.errors) {
      console.error(`FAIL: ${error}`);
    }

    console.error("BalaBase production preflight failed.");
    process.exitCode = 1;
  } else {
    console.log("BalaBase production environment preflight passed.");
    console.log("This checks configuration only; it does not certify storage, network, backups, or security.");
  }
}
