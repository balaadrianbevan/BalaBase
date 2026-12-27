import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TigrisRemoteRecoveryWorkspaceManager } from "./tigris-remote-recovery-workspace-manager.js";

test("creates distinct private workspaces under the configured root", () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-workspace-root-"));
  try {
    const manager = new TigrisRemoteRecoveryWorkspaceManager({ rootDirectory: join(root, "restore-staging") });
    const first = manager.create();
    const second = manager.create();
    assert.notEqual(first.id, second.id);
    assert.equal(resolve(first.directoryPath).startsWith(manager.rootDirectory + "/"), true);
    assert.equal(first.databaseDestinationPath, join(first.directoryPath, "metadata.sqlite"));
    assert.equal(first.fileDestinationPath, join(first.directoryPath, "files"));
    assert.equal(manager.cleanup(first.id), true);
    assert.equal(existsSync(first.directoryPath), false);
    assert.equal(existsSync(second.directoryPath), true);
    manager.cleanup(second.id);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects a symbolic-link restore root", () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-workspace-symlink-"));
  const real = join(root, "real");
  const link = join(root, "link");
  mkdirSync(real);
  symlinkSync(real, link);
  try {
    assert.throws(() => new TigrisRemoteRecoveryWorkspaceManager({ rootDirectory: link }), /real directory|symbolic link/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects caller-supplied paths as workspace identifiers", () => {
  const root = mkdtempSync(join(tmpdir(), "balabase-workspace-id-"));
  try {
    const manager = new TigrisRemoteRecoveryWorkspaceManager({ rootDirectory: join(root, "restore-staging") });
    assert.throws(() => manager.cleanup("../outside"), /workspace ID/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
