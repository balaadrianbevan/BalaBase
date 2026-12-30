import { Pool } from "pg";

function validateConnectionString(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("A PostgreSQL connection string is required.");
  }
  let parsed;
  try { parsed = new URL(value); } catch {
    throw new TypeError("The PostgreSQL connection string is invalid.");
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
    throw new TypeError("The PostgreSQL connection string must identify a database.");
  }
  if (parsed.searchParams.get("sslmode") === "disable") {
    throw new TypeError("TLS cannot be disabled for the host-owned PostgreSQL pool.");
  }
}

export async function createPool({
  connectionString,
  max = 10,
  connectionTimeoutMillis = 5000,
  idleTimeoutMillis = 30000,
  applicationName = "balabase-auth-rate-limiter"
} = {}) {
  validateConnectionString(connectionString);
  if (!Number.isInteger(max) || max < 1 || max > 50) throw new TypeError("PostgreSQL pool max must be between 1 and 50.");
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis,
    idleTimeoutMillis,
    application_name: applicationName,
    ssl: { rejectUnauthorized: true }
  });
  pool.on("error", () => {
    // Pool errors are intentionally not logged here: driver errors may contain
    // connection metadata. The host's structured logger should record a safe code.
  });
  try {
    await pool.query("SELECT 1");
  } catch {
    await pool.end().catch(() => {});
    throw new Error("The host-owned PostgreSQL pool failed its startup connectivity check.");
  }
  return pool;
}
