/*
 * BALABASE MULTI-DATABASE BACKUP SUITE RUNTIME
 * Coordinates independently verified snapshots for every persistent SQLite
 * store without duplicating databases that share a file path.
 * FOR THE GLORY OF YAHUAH
 */
import { resolve, join, dirname } from "node:path";
import { createRemoteDatabaseBackupRuntime } from "./remote-database-backup-runtime.js";

const SAFE_TARGET_NAME = /^[a-z][a-z0-9-]{0,63}$/;

function disabledRuntime() {
  let closed = false;
  return Object.freeze({
    policy: Object.freeze({ enabled: false }),
    async checkConnection() {
      return { connected: false, remote: false, local: false, reason: "disabled" };
    },
    async inspectBackupHealth() {
      return { status: "disabled", reason: "disabled", backupCount: 0, verifiedCount: 0, failedCount: 0, targets: [] };
    },
    async waitForIdle() { return true; },
    async close() {
      if (closed) return false;
      closed = true;
      return true;
    },
    getStatus() {
      return { enabled: false, remoteRequired: false, targetCount: 0, targets: [] };
    }
  });
}

export async function createDatabaseBackupSuiteRuntime(options = {}) {
  const env = options.env ?? process.env;
  const enabled = options.enabled ?? env.BALABASE_DATABASE_BACKUP_ENABLED === "true";
  if (typeof enabled !== "boolean") throw new TypeError("Backup suite enabled setting must be boolean.");
  if (!enabled) return disabledRuntime();

  const targets = options.targets;
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new TypeError("At least one persistent SQLite backup target is required when backups are enabled.");
  }
  const createRuntime = options.createRuntime ?? createRemoteDatabaseBackupRuntime;
  if (typeof createRuntime !== "function") throw new TypeError("A backup runtime factory is required.");

  const names = new Set();
  const paths = new Set();
  const baseBackupDirectory = resolve(options.backupDirectory ?? env.BALABASE_BACKUP_DIRECTORY ?? "./data/backups");
  const legacyCoreManifestPath = options.manifestPath ?? env.BALABASE_BACKUP_MANIFEST_PATH;
  const baseManifestDirectory = resolve(
    options.manifestDirectory ??
    env.BALABASE_BACKUP_MANIFEST_DIRECTORY ??
    (legacyCoreManifestPath ? dirname(resolve(legacyCoreManifestPath)) : "./data/backup-manifests")
  );
  const runtimes = [];

  try {
    for (const target of targets) {
      if (!target || typeof target.name !== "string" || !SAFE_TARGET_NAME.test(target.name) ||
          typeof target.databasePath !== "string" || !target.databasePath.trim() ||
          target.databasePath === ":memory:" ||
          !target.adapter?.database || typeof target.adapter.database.prepare !== "function") {
        throw new TypeError("Each backup target requires a safe name, persistent path and active SQLite adapter.");
      }
      const databasePath = resolve(target.databasePath);
      if (names.has(target.name)) throw new TypeError(`Duplicate backup target name: ${target.name}`);
      if (paths.has(databasePath)) throw new TypeError(`Duplicate backup database path: ${databasePath}`);
      names.add(target.name);
      paths.add(databasePath);

      const runtime = await createRuntime({
        env,
        enabled: true,
        adapter: target.adapter,
        databasePath,
        requiredTables: target.requiredTables ?? [],
        backupDirectory: join(baseBackupDirectory, target.name),
        manifestPath: target.name === "core" && legacyCoreManifestPath
          ? resolve(legacyCoreManifestPath)
          : join(baseManifestDirectory, `${target.name}.json`),
        backupKeyPrefix: `balabase/database-backups/${target.name}`,
        afterBackup: target.afterBackup,
        afterRetention: target.afterRetention,
        inspectAdditionalHealth: target.inspectAdditionalHealth,
        runOnStart: options.runOnStart ?? true
      });
      runtimes.push({ name: target.name, runtime });
    }
  } catch (error) {
    for (const entry of [...runtimes].reverse()) {
      try { await entry.runtime.close(); } catch {}
    }
    throw error;
  }

  let closed = false;
  let closing = null;
  const policy = Object.freeze({ enabled: true });

  async function waitForIdle() {
    const results = await Promise.all(runtimes.map(async ({ runtime }) => {
      const wait = typeof runtime.waitForIdle === "function"
        ? runtime.waitForIdle
        : runtime.scheduler?.waitForIdle;
      if (typeof wait !== "function") return true;
      return wait.call(typeof runtime.waitForIdle === "function" ? runtime : runtime.scheduler);
    }));
    return results.every(result => result !== false);
  }

  return Object.freeze({
    policy,
    async checkConnection() {
      if (closed) return { connected: false, reason: "closed", targets: [] };
      const results = await Promise.all(runtimes.map(async ({ name, runtime }) => ({
        name,
        ...(await runtime.checkConnection())
      })));
      return {
        connected: results.length > 0 && results.every(result => result.connected === true),
        remote: results.some(result => result.remote === true),
        local: results.every(result => result.local === true),
        targets: results
      };
    },
    async inspectBackupHealth() {
      if (closed) return { status: "critical", reason: "closed", backupCount: 0, verifiedCount: 0, failedCount: 0, targets: [] };
      const results = await Promise.all(runtimes.map(async ({ name, runtime }) => ({
        name,
        ...(await runtime.inspectBackupHealth())
      })));
      const status = results.every(result => result.status === "healthy") ? "healthy" : "critical";
      return {
        status,
        backupCount: results.reduce((sum, result) => sum + (result.backupCount ?? 0), 0),
        verifiedCount: results.reduce((sum, result) => sum + (result.verifiedCount ?? 0), 0),
        failedCount: results.reduce((sum, result) => sum + (result.failedCount ?? 0), 0),
        targets: results
      };
    },
    waitForIdle,
    async close() {
      if (closed) return false;
      if (closing) return closing;
      closing = (async () => {
        const idle = await waitForIdle();
        if (!idle) {
          throw new Error("Backup suite cannot close while one or more backup targets are still active.");
        }
        const errors = [];
        for (const entry of [...runtimes].reverse()) {
          try { await entry.runtime.close(); } catch (error) { errors.push(error); }
        }
        closed = true;
        if (errors.length) throw new AggregateError(errors, "One or more database backup targets failed to close.");
        return true;
      })();
      try {
        return await closing;
      } finally {
        closing = null;
      }
    },
    getStatus() {
      return {
        enabled: true,
        remoteRequired: runtimes.some(({ runtime }) => runtime.getStatus().remoteRequired),
        targetCount: runtimes.length,
        targets: runtimes.map(({ name, runtime }) => ({ name, ...runtime.getStatus() }))
      };
    }
  });
}
