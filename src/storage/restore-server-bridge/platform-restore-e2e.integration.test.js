import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BalaBaseSecurityContext } from "../../security/security-context.js";
import { PlatformRestoreServerRuntimeFactory } from "./platform-restore-server-runtime-factory.js";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const TOKEN = "s".repeat(48);
const ORIGIN = "https://app.example";

function createSqlite(path, schema) {
  const database = new DatabaseSync(path);
  database.exec(schema);
  database.close();
  return readFileSync(path);
}
function makeRequest(path, body, method = "POST") {
  const bytes = Buffer.from(JSON.stringify(body ?? {}));
  return {
    url: path,
    method,
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      cookie: "balabase_session=" + TOKEN,
      "content-length": String(bytes.length)
    },
    async *[Symbol.asyncIterator]() { if (method !== "GET") yield bytes; }
  };
}
function makeResponse() {
  return {
    headersSent: false,
    writableEnded: false,
    writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true; },
    end(body) { this.body = JSON.parse(body); this.writableEnded = true; }
  };
}

test("native platform runtime discovers, authorizes and stages a complete remote database backup set", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-platform-e2e-"));
  const objects = new Map();
  const snapshotId = randomUUID();
  const backupSetId = randomUUID();
  const storedName = randomUUID() + ".bin";
  const fileBytes = Buffer.from("BalaBase Phase 1 isolated restore fixture: database and file content.");
  const definitions = [
    { id: "core", requiredTables: ["database_collections", "database_records"], schema: "CREATE TABLE database_collections (id TEXT PRIMARY KEY); CREATE TABLE database_records (id TEXT PRIMARY KEY); INSERT INTO database_collections VALUES ('restore-fixture'); INSERT INTO database_records VALUES ('restore-fixture');" },
    { id: "users", requiredTables: ["users"], schema: "CREATE TABLE users (id TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO users VALUES ('restore-fixture', 'synthetic-user');" },
    { id: "sessions", requiredTables: ["sessions"], schema: "CREATE TABLE sessions (id TEXT PRIMARY KEY); INSERT INTO sessions VALUES ('restore-fixture');" },
    { id: "projects", requiredTables: ["projects", "project_members"], schema: "CREATE TABLE projects (id TEXT PRIMARY KEY); CREATE TABLE project_members (id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('restore-fixture'); INSERT INTO project_members VALUES ('restore-fixture');" },
    { id: "file-metadata", requiredTables: ["stored_files"], schema: "CREATE TABLE stored_files (stored_name TEXT PRIMARY KEY, size INTEGER NOT NULL); INSERT INTO stored_files VALUES ('" + storedName + "', " + fileBytes.length + ");" },
    { id: "file-quotas", requiredTables: ["project_file_quotas", "project_file_usage", "owner_file_quotas", "file_upload_reservations"], schema: "CREATE TABLE project_file_quotas (id TEXT PRIMARY KEY); CREATE TABLE project_file_usage (id TEXT PRIMARY KEY); CREATE TABLE owner_file_quotas (id TEXT PRIMARY KEY); CREATE TABLE file_upload_reservations (id TEXT PRIMARY KEY);" },
    { id: "migration-audit", requiredTables: ["database_shard_migration_recovery_audit"], schema: "CREATE TABLE database_shard_migration_recovery_audit (id TEXT PRIMARY KEY);" }
  ];
  const targets = [];
  for (const definition of definitions) {
    const path = join(root, definition.id + ".sqlite");
    const bytes = createSqlite(path, definition.schema);
    const key = "database/" + definition.id + "/backup.sqlite";
    const digest = sha(bytes);
    objects.set(key, bytes);
    targets.push({
      targetId: definition.id,
      key,
      sha256: digest,
      manifestId: randomUUID(),
      createdAt: new Date().toISOString()
    });
  }

  const metadata = targets.find(target => target.targetId === "file-metadata");
  const fileManifestKey = "file-snapshots/" + snapshotId + "/snapshot-manifest.json";
  const fileObjectKey = "file-snapshots/" + snapshotId + "/" + storedName;
  const fileDigest = sha(fileBytes);
  objects.set(fileObjectKey, fileBytes);
  const fileManifest = Buffer.from(JSON.stringify({
    version: 1,
    snapshotId,
    remoteDatabaseBackupKey: metadata.key,
    databaseBackupSha256: metadata.sha256,
    files: [{ storedName, sizeBytes: fileBytes.length, sha256: fileDigest }],
    uploadedFiles: [{ key: fileObjectKey, sizeBytes: fileBytes.length, sha256: fileDigest }],
    fileCount: 1,
    totalBytes: fileBytes.length
  }));
  objects.set(fileManifestKey, fileManifest);

  const backupSet = Buffer.from(JSON.stringify({
    version: 1,
    backupSetId,
    createdAt: new Date().toISOString(),
    consistency: {
      mode: "sequential-coordinated",
      atomicSnapshot: false,
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString()
    },
    targets,
    fileSnapshot: {
      snapshotId,
      manifestKey: fileManifestKey,
      manifestSha256: sha(fileManifest),
      databaseBackupKey: metadata.key,
      databaseBackupSha256: metadata.sha256,
      fileCount: 1,
      totalBytes: fileBytes.length
    }
  }));
  objects.set("backup-sets/" + backupSetId + "/manifest.json", backupSet);

  const objectStorage = {
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) throw new Error("Remote object not found.");
      return { key, body, sizeBytes: body.length, sha256: sha(body) };
    },
    async listObjects() { return { objects: [] }; },
    async listAllObjects({ prefix }) {
      return [...objects.keys()]
        .filter(key => key.startsWith(prefix))
        .map(key => ({ key, lastModified: new Date().toISOString(), sizeBytes: objects.get(key).length }));
    }
  };
  const securityContextAuthenticator = new BalaBaseSecurityContext({
    async validateSession(token) {
      assert.equal(token, TOKEN);
      return { userId: "operator-1", expiresAt: Date.now() + 120000 };
    }
  });
  const runtime = PlatformRestoreServerRuntimeFactory.create({
    objectStorage,
    securityContextAuthenticator,
    operatorIds: ["operator-1"],
    allowedOrigin: ORIGIN,
    authorizationDatabasePath: join(root, "platform-authorization.sqlite"),
    workspaceDirectory: join(root, "restore-workspaces"),
    targets: definitions.map(({ id, requiredTables }) => ({ id, requiredTables }))
  });

  try {
    const latestResponse = makeResponse();
    await runtime.handle(makeRequest("/api/platform/database/backup-sets/latest", {}, "GET"), latestResponse);
    assert.equal(latestResponse.status, 200);
    assert.equal(latestResponse.body.backupSet.backupSetId, backupSetId);
    assert.equal(latestResponse.body.backupSet.backupSetSha256, sha(backupSet));

    const restoreResponse = makeResponse();
    await runtime.handle(makeRequest("/api/platform/database/restore", {
      backupSetId,
      backupSetSha256: sha(backupSet),
      operatorReference: "phase1-e2e-drill",
      confirmation: "RESTORE_ALL_DATABASES"
    }), restoreResponse);
    assert.equal(restoreResponse.status, 200, JSON.stringify(restoreResponse.body));
    assert.equal(restoreResponse.body.result.success, true);
    assert.equal(restoreResponse.body.result.cutoverPerformed, false);
    assert.deepEqual(Object.keys(restoreResponse.body.result.databases), [
      "core", "users", "sessions", "projects", "file-metadata", "file-quotas", "migration-audit"
    ]);
    assert.equal(restoreResponse.body.result.files.verified, true);
    assert.equal(restoreResponse.body.result.files.fileCount, 1);
    assert.equal(restoreResponse.body.result.files.totalBytes, fileBytes.length);
    assert.match(restoreResponse.body.result.restoreWorkspaceId, /^restore-[A-Za-z0-9_-]{6}$/);

    const workspace = join(root, "restore-workspaces", restoreResponse.body.result.restoreWorkspaceId);
    const restoredFile = readFileSync(join(workspace, "files", storedName));
    assert.deepEqual(restoredFile, fileBytes);
    const restoredMetadata = new DatabaseSync(join(workspace, "databases", "file-metadata.sqlite"), { readOnly: true });
    try {
      const row = restoredMetadata.prepare("SELECT stored_name, size FROM stored_files WHERE stored_name = ?").get(storedName);
      assert.equal(row.stored_name, storedName);
      assert.equal(Number(row.size), fileBytes.length);
    } finally {
      restoredMetadata.close();
    }
    const restoredCore = new DatabaseSync(join(workspace, "databases", "core.sqlite"), { readOnly: true });
    try {
      assert.equal(restoredCore.prepare("SELECT id FROM database_records WHERE id = ?").get("restore-fixture").id, "restore-fixture");
    } finally {
      restoredCore.close();
    }
  } finally {
    await runtime.close();
  }

  const authorizationDatabase = new DatabaseSync(join(root, "platform-authorization.sqlite"), { readOnly: true });
  try {
    const replayCount = Number(authorizationDatabase.prepare("SELECT COUNT(*) AS count FROM balabase_restore_authorization_replays").get().count);
    const auditCount = Number(authorizationDatabase.prepare("SELECT COUNT(*) AS count FROM balabase_restore_authorization_audit").get().count);
    assert.equal(replayCount, 1);
    assert.ok(auditCount >= 2);
  } finally {
    authorizationDatabase.close();
    rmSync(root, { recursive: true, force: true });
  }
});
