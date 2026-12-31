/*
 * BALABASE PERSISTENT DEPLOYMENT LIFECYCLE STORE
 * Records build/deploy/rollback state; does not run builds or deploy workloads.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const TRANSITIONS = Object.freeze({
  queued: new Set(["building", "cancelled"]),
  building: new Set(["deploying", "failed", "cancelled"]),
  deploying: new Set(["ready", "failed", "rolling_back"]),
  ready: new Set(["rolling_back"]),
  failed: new Set(["queued"]),
  rolling_back: new Set(["rolled_back", "failed"]),
  rolled_back: new Set(),
  cancelled: new Set()
});
const STATUSES = new Set(Object.keys(TRANSITIONS));
const MAX_MANIFEST_BYTES = 64 * 1024;

export class DeploymentLifecycleError extends Error {
  constructor(message, code = "DEPLOYMENT_LIFECYCLE_ERROR") {
    super(message); this.name = "DeploymentLifecycleError"; this.code = code;
  }
}
function id(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 || value.includes("/") || value.includes("\\") || value.includes("\0")) {
    throw new DeploymentLifecycleError(`Invalid ${label}.`, "INVALID_DEPLOYMENT");
  }
  return value.trim();
}
function toDeployment(row) {
  if (!row) return null;
  return {
    id: row.id, projectId: row.project_id, appId: row.app_id,
    commitSha: row.commit_sha, environment: row.environment,
    manifest: JSON.parse(row.manifest_json), status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
    failureReason: row.failure_reason
  };
}
export class SQLiteDeploymentLifecycleStore {
  constructor(databasePath = "./data/balabase-deployments.sqlite") {
    if (typeof databasePath !== "string" || !databasePath.trim()) throw new DeploymentLifecycleError("A deployment database path is required.", "INVALID_DATABASE_PATH");
    this.db = new DatabaseSync(databasePath);
    this.closed = false;
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS deployments (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, app_id TEXT NOT NULL,
        commit_sha TEXT NOT NULL, environment TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','building','deploying','ready','failed','rolling_back','rolled_back','cancelled')),
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        failure_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_deployments_project
        ON deployments(project_id, created_at DESC);
    `);
    this.insert = this.db.prepare(`
      INSERT INTO deployments
      (id, project_id, app_id, commit_sha, environment, manifest_json, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)
    `);
    this.byId = this.db.prepare("SELECT * FROM deployments WHERE id = ?");
    this.byProject = this.db.prepare("SELECT * FROM deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT ?");
  }
  assertOpen() {
    if (this.closed) throw new DeploymentLifecycleError("Deployment lifecycle store is closed.", "STORE_CLOSED");
  }
  create({ id: deploymentId = randomUUID(), projectId, appId, commitSha, environment = "production", manifest = {}, now = Date.now() } = {}) {
    this.assertOpen();
    const cleanId = id(deploymentId, "deployment ID");
    const cleanProject = id(projectId, "project ID");
    const cleanApp = id(appId, "application ID");
    if (typeof commitSha !== "string" || !/^[a-f0-9]{40}$/i.test(commitSha)) {
      throw new DeploymentLifecycleError("A full Git commit SHA is required.", "INVALID_COMMIT_SHA");
    }
    if (typeof environment !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(environment)) {
      throw new DeploymentLifecycleError("Invalid deployment environment.", "INVALID_ENVIRONMENT");
    }
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) ||
        (Object.getPrototypeOf(manifest) !== Object.prototype && Object.getPrototypeOf(manifest) !== null) ||
        Object.getOwnPropertySymbols(manifest).length) {
      throw new DeploymentLifecycleError("Deployment manifest must be a plain object.", "INVALID_DEPLOYMENT_MANIFEST");
    }
    if (!Number.isSafeInteger(now) || now < 0) throw new DeploymentLifecycleError("Invalid deployment timestamp.", "INVALID_DEPLOYMENT_TIME");
    let json;
    try { json = JSON.stringify(manifest); } catch { throw new DeploymentLifecycleError("Deployment manifest must be JSON serializable.", "INVALID_DEPLOYMENT_MANIFEST"); }
    if (Buffer.byteLength(json, "utf8") > MAX_MANIFEST_BYTES) throw new DeploymentLifecycleError("Deployment manifest exceeds 64 KiB.", "DEPLOYMENT_MANIFEST_TOO_LARGE");
    this.insert.run(cleanId, cleanProject, cleanApp, commitSha.toLowerCase(), environment, json, now, now);
    return this.get(cleanId);
  }
  get(deploymentId) {
    this.assertOpen();
    return toDeployment(this.byId.get(id(deploymentId, "deployment ID")));
  }
  listForProject(projectId, limit = 100) {
    this.assertOpen();
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new DeploymentLifecycleError("Invalid deployment list limit.", "INVALID_DEPLOYMENT_LIMIT");
    return this.byProject.all(id(projectId, "project ID"), limit).map(toDeployment);
  }
  transition(deploymentId, nextStatus, { expectedStatus, reason = null, now = Date.now() } = {}) {
    this.assertOpen();
    const cleanId = id(deploymentId, "deployment ID");
    if (!STATUSES.has(nextStatus) || !Number.isSafeInteger(now) || now < 0) throw new DeploymentLifecycleError("Invalid deployment transition.", "INVALID_DEPLOYMENT_TRANSITION");
    const current = this.get(cleanId);
    if (!current) throw new DeploymentLifecycleError("Deployment not found.", "DEPLOYMENT_NOT_FOUND");
    if (expectedStatus !== undefined && current.status !== expectedStatus) return false;
    if (now < current.updatedAt) {
      throw new DeploymentLifecycleError(
        "Deployment transition timestamp cannot move backwards.",
        "INVALID_DEPLOYMENT_TIME"
      );
    }
    if (!TRANSITIONS[current.status].has(nextStatus)) throw new DeploymentLifecycleError(`Transition ${current.status} -> ${nextStatus} is not allowed.`, "INVALID_DEPLOYMENT_TRANSITION");
    const failureReason = nextStatus === "failed"
      ? String(reason || "Deployment failed.").slice(0, 500)
      : nextStatus === "ready" || nextStatus === "rolled_back" ? null : current.failureReason;
    const result = this.db.prepare(`
      UPDATE deployments SET status = ?, updated_at = ?, failure_reason = ?
      WHERE id = ? AND status = ?
    `).run(nextStatus, now, failureReason, cleanId, current.status);
    return result.changes === 1;
  }
  checkConnection() {
    if (this.closed) return false;
    try { this.db.prepare("SELECT 1").get(); return true; } catch { return false; }
  }
  close() {
    if (this.closed) return false;
    this.closed = true;
    this.db.close();
    return true;
  }
}
