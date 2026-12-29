
/*
 * BALABASE FILE STORAGE RECONCILIATION TESTS
 * Module: Storage Usage Consistency Reports
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtemp,
  rm,
  unlink
} from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { BalaBaseFileStorage } from "./file-storage.js";
import { BalaBaseFileStorageQuota } from "./file-storage-quota.js";
import { BalaBaseFileStorageIntegrity } from "./file-storage-integrity.js";
import {
  createQuotaEnforcedFileStorage
} from "./file-storage-quota-integration.js";

import {
  BalaBaseFileStorageReconciliation
} from "./file-storage-reconciliation.js";

async function createEnvironment() {
  const root = await mkdtemp(
    join(tmpdir(), "balabase-reconciliation-")
  );

  const storagePath = join(root, "files");

  const fileStorage = new BalaBaseFileStorage({
    databasePath: join(root, "files.sqlite"),
    storagePath
  });

  const quota = new BalaBaseFileStorageQuota({
    databasePath: join(root, "quota.sqlite")
  });

  const integrity = new BalaBaseFileStorageIntegrity({
    fileStorage
  });

  const storage = createQuotaEnforcedFileStorage({
    fileStorage,
    quota
  });

  const reconciliation = new BalaBaseFileStorageReconciliation({
    fileStorage,
    quota,
    integrity
  });

  return {
    root,
    storagePath,
    fileStorage,
    quota,
    integrity,
    storage,
    reconciliation
  };
}

async function cleanup(env) {
  if (!env) return;

  try {
    env.fileStorage.close();
  } catch {}

  try {
    env.quota.close();
  } catch {}

  await rm(env.root, {
    recursive: true,
    force: true
  });
}

async function uploadSample(env, size = 300) {
  return env.storage.upload({
    ownerId: "reconciliation-owner",
    projectId: "reconciliation-project",
    filename: "sample.txt",
    contentType: "text/plain",
    data: Buffer.alloc(size, 65)
  });
}

test("requires file storage and quota dependencies", () => {
  assert.throws(
    () => new BalaBaseFileStorageReconciliation({}),
    TypeError
  );
});

test("reports consistent file and quota usage", async () => {
  const env = await createEnvironment();

  try {
    await uploadSample(env);

    const report = await env.reconciliation.preview();

    assert.equal(report.success, true);
    assert.equal(report.mode, "DRY_RUN");
    assert.equal(report.changesApplied, false);

    assert.equal(report.summary.projectsChecked, 1);
    assert.equal(report.summary.inconsistentProjects, 0);
    assert.equal(report.projects[0].consistent, true);
    assert.equal(
      report.projects[0].expected.usedBytes,
      300
    );
    assert.equal(
      report.projects[0].recorded.usedBytes,
      300
    );
  } finally {
    await cleanup(env);
  }
});

test("detects incorrect recorded file usage", async () => {
  const env = await createEnvironment();

  try {
    await uploadSample(env);

    env.quota.database.prepare(`
      UPDATE project_file_usage
      SET used_bytes = 1
      WHERE owner_id = ?
        AND project_id = ?
    `).run(
      "reconciliation-owner",
      "reconciliation-project"
    );

    const report = await env.reconciliation.preview();
    const project = report.projects[0];

    assert.equal(project.usageMismatch, true);
    assert.ok(project.issues.includes("FILE_USAGE_MISMATCH"));
    assert.equal(project.consistent, false);
  } finally {
    await cleanup(env);
  }
});

test("detects reservation accounting mismatches", async () => {
  const env = await createEnvironment();

  try {
    env.quota.reserveUpload({
      ownerId: "reconciliation-owner",
      projectId: "reconciliation-project",
      size: 100
    });

    env.quota.database.prepare(`
      UPDATE project_file_usage
      SET reserved_bytes = 1
      WHERE owner_id = ?
        AND project_id = ?
    `).run(
      "reconciliation-owner",
      "reconciliation-project"
    );

    const report = await env.reconciliation.preview();
    const project = report.projects[0];

    assert.equal(project.reservationMismatch, true);
    assert.ok(
      project.issues.includes("RESERVATION_USAGE_MISMATCH")
    );
    assert.equal(project.eligibleForFutureRepair, false);
  } finally {
    await cleanup(env);
  }
});

test("flags projects containing missing physical files", async () => {
  const env = await createEnvironment();

  try {
    const uploaded = await uploadSample(env);

    const row = env.fileStorage.database.prepare(`
      SELECT stored_name
      FROM stored_files
      WHERE id = ?
    `).get(uploaded.id);

    await unlink(join(env.storagePath, row.stored_name));

    const report = await env.reconciliation.preview();
    const project = report.projects[0];

    assert.ok(
      project.issues.includes("PHYSICAL_FILE_INTEGRITY_ISSUES")
    );
    assert.equal(project.integrityIssues.length, 1);
    assert.equal(project.eligibleForFutureRepair, false);
  } finally {
    await cleanup(env);
  }
});

test("detects file records without quota usage records", async () => {
  const env = await createEnvironment();

  try {
    await env.fileStorage.upload({
      ownerId: "reconciliation-owner",
      projectId: "reconciliation-project",
      filename: "untracked.txt",
      contentType: "text/plain",
      data: Buffer.from("not quota tracked")
    });

    const report = await env.reconciliation.preview();
    const project = report.projects[0];

    assert.equal(project.recorded.usedBytes, 0);
    assert.ok(
      project.issues.includes("MISSING_QUOTA_USAGE_RECORD")
    );
    assert.equal(project.consistent, false);
  } finally {
    await cleanup(env);
  }
});

test("dry-run preview does not change quota usage", async () => {
  const env = await createEnvironment();

  try {
    await uploadSample(env);

    const before = env.quota.database.prepare(`
      SELECT
        used_bytes,
        used_files,
        reserved_bytes,
        reserved_files
      FROM project_file_usage
      WHERE owner_id = ?
        AND project_id = ?
    `).get(
      "reconciliation-owner",
      "reconciliation-project"
    );

    const report = await env.reconciliation.preview();

    const after = env.quota.database.prepare(`
      SELECT
        used_bytes,
        used_files,
        reserved_bytes,
        reserved_files
      FROM project_file_usage
      WHERE owner_id = ?
        AND project_id = ?
    `).get(
      "reconciliation-owner",
      "reconciliation-project"
    );

    assert.deepEqual(after, before);
    assert.equal(report.changesApplied, false);
  } finally {
    await cleanup(env);
  }
});

test("checks projects that have quota usage but no files", async () => {
  const env = await createEnvironment();

  try {
    env.quota.ensureUsage(
      "empty-project-owner",
      "empty-project"
    );

    const report = await env.reconciliation.preview();

    const project = report.projects.find(
      item =>
        item.ownerId === "empty-project-owner" &&
        item.projectId === "empty-project"
    );

    assert.ok(project);
    assert.equal(project.expected.usedBytes, 0);
    assert.equal(project.expected.usedFiles, 0);
    assert.equal(project.consistent, true);
  } finally {
    await cleanup(env);
  }
});

console.log(
  "\nBALABASE FILE STORAGE RECONCILIATION TESTS"
);
