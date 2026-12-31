import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PlatformRestoreServerRuntimeFactory } from "./platform-restore-server-runtime-factory.js";

test("composes durable operator authorization and platform recovery runtime", async () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-platform-runtime-"));
  const runtime = PlatformRestoreServerRuntimeFactory.create({
    objectStorage: {
      async getObject() { throw new Error("not called"); },
      async listObjects() { return { objects: [] }; },
      async listAllObjects() { return []; }
    },
    securityContextAuthenticator: { async authenticateSession() { return Object.freeze({}); } },
    operatorIds: ["operator-1"],
    allowedOrigin: "https://app.example",
    authorizationDatabasePath: join(root, "auth.sqlite"),
    workspaceDirectory: join(root, "workspaces"),
    targets: [
      { id: "core", requiredTables: ["database_collections", "database_records"] },
      { id: "file-metadata", requiredTables: ["stored_files"] }
    ]
  });
  try {
    assert.equal((await runtime.health()).healthy, true);
  } finally {
    await runtime.close();
    assert.equal((await runtime.health()).healthy, false);
    rmSync(root, { recursive: true, force: true });
  }
});
