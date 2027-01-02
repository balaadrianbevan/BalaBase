import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDatabaseBackupSuiteRuntime } from "./database-backup-suite-runtime.js";

function target(name, path = `/tmp/${name}.sqlite`) {
  return { name, databasePath: path, adapter: { database: { prepare() {} } } };
}

test("disabled backup suite does not require targets or create runtimes", async () => {
  const runtime = await createDatabaseBackupSuiteRuntime({ env: {} });
  assert.equal(runtime.policy.enabled, false);
  assert.equal(runtime.getStatus().targetCount, 0);
  assert.equal((await runtime.inspectBackupHealth()).status, "disabled");
  assert.equal(await runtime.close(), true);
  assert.equal(await runtime.close(), false);
});

test("backup suite creates isolated target paths and aggregates health", async () => {
  const created = [];
  const runtime = await createDatabaseBackupSuiteRuntime({
    enabled: true,
    targets: [target("core"), target("users")],
    backupDirectory: "/tmp/suite-backups",
    manifestDirectory: "/tmp/suite-manifests",
    manifestPath: "/tmp/legacy/core-manifest.json",
    createRuntime: async options => {
      created.push(options);
      return {
        policy: { enabled: true },
        scheduler: { waitForIdle: async () => true },
        checkConnection: async () => ({ connected: true, remote: true, local: true }),
        inspectBackupHealth: async () => ({ status: "healthy", backupCount: 1, verifiedCount: 1, failedCount: 0 }),
        close: async () => true,
        getStatus: () => ({ remoteRequired: true })
      };
    }
  });
  assert.equal(created.length, 2);
  assert.equal(created[0].backupDirectory, "/tmp/suite-backups/core");
  assert.equal(created[1].manifestPath, "/tmp/suite-manifests/users.json");
  assert.equal(created[0].backupKeyPrefix, "balabase/database-backups/core");
  assert.equal(created[0].manifestPath, "/tmp/legacy/core-manifest.json");
  assert.equal((await runtime.checkConnection()).connected, true);
  const health = await runtime.inspectBackupHealth();
  assert.equal(health.status, "healthy");
  assert.equal(health.backupCount, 2);
  assert.equal(runtime.getStatus().targetCount, 2);
  assert.equal(await runtime.waitForIdle(), true);
  assert.equal(await runtime.close(), true);
});

test("backup suite rejects duplicate names and database paths", async () => {
  const factory = async () => ({ close: async () => true });
  await assert.rejects(
    createDatabaseBackupSuiteRuntime({ enabled: true, targets: [target("core"), target("core", "/tmp/other.sqlite")], createRuntime: factory }),
    /Duplicate backup target name/
  );
  await assert.rejects(
    createDatabaseBackupSuiteRuntime({ enabled: true, targets: [target("core"), target("users", "/tmp/core.sqlite")], createRuntime: factory }),
    /Duplicate backup database path/
  );
});

test("backup suite closes already-created runtimes if later target initialization fails", async () => {
  const closed = [];
  let calls = 0;
  await assert.rejects(
    createDatabaseBackupSuiteRuntime({
      enabled: true,
      targets: [target("core"), target("users")],
      createRuntime: async () => {
        calls += 1;
        if (calls === 2) throw new Error("remote provider unavailable");
        return { close: async () => { closed.push("core"); } };
      }
    }),
    /remote provider unavailable/
  );
  assert.deepEqual(closed, ["core"]);
});

test("backup suite fails readiness when any target is unhealthy", async () => {
  let index = 0;
  const runtime = await createDatabaseBackupSuiteRuntime({
    enabled: true,
    targets: [target("core"), target("users")],
    createRuntime: async () => {
      const current = index++;
      return {
        checkConnection: async () => ({ connected: true }),
        inspectBackupHealth: async () => ({ status: current ? "critical" : "healthy", backupCount: 1, verifiedCount: 1, failedCount: current ? 1 : 0 }),
        close: async () => true,
        getStatus: () => ({ remoteRequired: false })
      };
    }
  });
  assert.equal((await runtime.inspectBackupHealth()).status, "critical");
  assert.equal((await runtime.checkConnection()).connected, true);
  await runtime.close();
});

test("suite performs and verifies independent online SQLite backups", async () => {
  const directory = await mkdtemp(join(tmpdir(), "balabase-backup-suite-"));
  const targets = [];
  let runtime;
  try {
    for (const name of ["core", "users"]) {
      const databasePath = join(directory, `${name}.sqlite`);
      const database = new DatabaseSync(databasePath);
      if (name === "core") {
        database.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL); INSERT INTO database_collections VALUES ('one'); INSERT INTO database_records VALUES ('record-one', 'one');");
        targets.push({
          name, databasePath, adapter: { database },
          requiredTables: ["database_collections", "database_records"]
        });
      } else {
        database.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL); INSERT INTO users VALUES ('one', 'user@example.invalid');");
        targets.push({
          name, databasePath, adapter: { database },
          requiredTables: ["users"]
        });
      }
    }
    runtime = await createDatabaseBackupSuiteRuntime({
      enabled: true,
      env: { BALABASE_DATABASE_BACKUP_INTERVAL_MS: "900000" },
      targets,
      backupDirectory: join(directory, "backups"),
      manifestDirectory: join(directory, "manifests"),
      runOnStart: true
    });
    await runtime.waitForIdle();
    const health = await runtime.inspectBackupHealth();
    assert.equal(health.status, "healthy");
    assert.equal(health.backupCount, 2);
    assert.equal(health.verifiedCount, 2);
    assert.deepEqual(runtime.getStatus().targets.map(item => item.name), ["core", "users"]);
    assert.deepEqual(
      health.targets.map(item => item.name),
      ["core", "users"]
    );
    assert.ok(health.targets.every(item =>
      item.status === "healthy" && item.backupCount === 1 &&
      item.verifiedCount === 1 && item.failedCount === 0
    ));
  } finally {
    if (runtime) await runtime.close();
    for (const item of targets) item.adapter.database.close();
    await rm(directory, { recursive: true, force: true });
  }
});


test("forwards file-content backup hooks to the registered database target", async () => {
  const afterBackup = async () => ({ success: true });
  const afterRetention = async () => ({ success: true });
  const inspectAdditionalHealth = async () => ({ status: "healthy" });
  let received;
  const runtime = await createDatabaseBackupSuiteRuntime({
    enabled: true,
    targets: [{
      ...target("file-metadata"),
      afterBackup,
      afterRetention,
      inspectAdditionalHealth
    }],
    createRuntime: async options => {
      received = options;
      return {
        checkConnection: async () => ({ connected: true }),
        inspectBackupHealth: async () => ({ status: "healthy" }),
        close: async () => true,
        getStatus: () => ({ remoteRequired: false })
      };
    }
  });
  assert.equal(received.afterBackup, afterBackup);
  assert.equal(received.afterRetention, afterRetention);
  assert.equal(received.inspectAdditionalHealth, inspectAdditionalHealth);
  await runtime.close();
});


test("suite waits for every active target before closing in reverse order", async () => {
  const events = [];
  const runtime = await createDatabaseBackupSuiteRuntime({
    enabled: true,
    targets: [target("core"), target("users")],
    createRuntime: async ({ databasePath }) => {
      const name = databasePath.endsWith("core.sqlite") ? "core" : "users";
      return {
        scheduler: {
          async waitForIdle() { events.push(`idle:${name}`); return true; }
        },
        async close() { events.push(`close:${name}`); return true; },
        getStatus: () => ({ remoteRequired: false })
      };
    }
  });
  assert.equal(await runtime.close(), true);
  assert.deepEqual(events, ["idle:core", "idle:users", "close:users", "close:core"]);
  assert.equal(await runtime.close(), false);
});

test("suite refuses to close while a backup is active and allows a safe retry", async () => {
  let idle = false;
  let closeCalls = 0;
  const runtime = await createDatabaseBackupSuiteRuntime({
    enabled: true,
    targets: [target("core")],
    createRuntime: async () => ({
      scheduler: { async waitForIdle() { return idle; } },
      async close() { closeCalls += 1; },
      getStatus: () => ({ remoteRequired: false })
    })
  });
  await assert.rejects(runtime.close(), /still active/);
  assert.equal(closeCalls, 0);
  idle = true;
  assert.equal(await runtime.close(), true);
  assert.equal(closeCalls, 1);
});

test("concurrent backup-suite close calls share one shutdown operation", async () => {
  let closeCalls = 0;
  let releaseClose;
  const closeGate = new Promise(resolve => { releaseClose = resolve; });
  const runtime = await createDatabaseBackupSuiteRuntime({
    enabled: true,
    targets: [target("core")],
    createRuntime: async () => ({
      scheduler: { async waitForIdle() { return true; } },
      async close() { closeCalls += 1; await closeGate; },
      getStatus: () => ({ remoteRequired: false })
    })
  });
  const first = runtime.close();
  const second = runtime.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closeCalls, 1);
  releaseClose();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(await runtime.close(), false);
});
