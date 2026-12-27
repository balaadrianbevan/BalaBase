
/*
 * BALABASE FILE STORAGE INTEGRITY TESTS
 * Module: File Storage Integrity Audit
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  unlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BalaBaseFileStorage } from "./file-storage.js";
import {
  BalaBaseFileStorageIntegrity,
  FileStorageIntegrityError
} from "./file-storage-integrity.js";

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(error);
  }
}

async function createEnvironment() {
  const root = await mkdtemp(
    join(tmpdir(), "balabase-integrity-")
  );

  const storagePath = join(root, "files");

  const fileStorage = new BalaBaseFileStorage({
    databasePath: join(root, "files.sqlite"),
    storagePath
  });

  const integrity = new BalaBaseFileStorageIntegrity({
    fileStorage
  });

  return {
    root,
    storagePath,
    fileStorage,
    integrity
  };
}

async function cleanup(environment) {
  if (!environment) return;

  try {
    environment.fileStorage.close();
  } catch {
    // Database may already be closed.
  }

  await rm(environment.root, {
    recursive: true,
    force: true
  });
}

async function uploadSample(fileStorage, filename = "sample.txt") {
  return fileStorage.upload({
    ownerId: "integrity-test-owner",
    projectId: "integrity-test-project",
    filename,
    contentType: "text/plain",
    data: Buffer.from("BalaBase integrity test")
  });
}

console.log("\nBALABASE FILE STORAGE INTEGRITY TESTS\n");

await test("creates an integrity auditor with valid storage", async () => {
  const env = await createEnvironment();

  try {
    assert.ok(
      env.integrity instanceof BalaBaseFileStorageIntegrity
    );
  } finally {
    await cleanup(env);
  }
});

await test("rejects invalid storage dependencies", async () => {
  assert.throws(
    () => new BalaBaseFileStorageIntegrity({}),
    TypeError
  );
});

await test("reports healthy storage correctly", async () => {
  const env = await createEnvironment();

  try {
    await uploadSample(env.fileStorage);

    const report = await env.integrity.audit();

    assert.equal(report.success, true);
    assert.equal(report.summary.databaseRecords, 1);
    assert.equal(report.summary.missingFiles, 0);
    assert.equal(report.summary.orphanFiles, 0);
    assert.equal(report.summary.sizeMismatches, 0);
    assert.equal(report.summary.healthy, true);
  } finally {
    await cleanup(env);
  }
});

await test("detects a database record with a missing physical file", async () => {
  const env = await createEnvironment();

  try {
    const uploaded = await uploadSample(env.fileStorage);

    const row = env.fileStorage.database.prepare(`
      SELECT stored_name
      FROM stored_files
      WHERE id = ?
    `).get(uploaded.id);

    await unlink(join(env.storagePath, row.stored_name));

    const report = await env.integrity.audit();

    assert.equal(report.summary.missingFiles, 1);
    assert.equal(report.missingFiles[0].fileId, uploaded.id);
    assert.equal(report.summary.healthy, false);
  } finally {
    await cleanup(env);
  }
});

await test("detects an unreferenced physical file", async () => {
  const env = await createEnvironment();

  try {
    await mkdir(env.storagePath, { recursive: true });

    await writeFile(
      join(env.storagePath, "orphan-test.bin"),
      Buffer.from("unreferenced")
    );

    const report = await env.integrity.audit();

    assert.equal(report.summary.orphanFiles, 1);
    assert.ok(report.orphanFiles.includes("orphan-test.bin"));
    assert.equal(report.summary.healthy, false);
  } finally {
    await cleanup(env);
  }
});

await test("detects a stored file with an unexpected size", async () => {
  const env = await createEnvironment();

  try {
    const uploaded = await uploadSample(env.fileStorage);

    const row = env.fileStorage.database.prepare(`
      SELECT stored_name
      FROM stored_files
      WHERE id = ?
    `).get(uploaded.id);

    await writeFile(
      join(env.storagePath, row.stored_name),
      Buffer.from("different size")
    );

    const report = await env.integrity.audit();

    assert.equal(report.summary.sizeMismatches, 1);
    assert.equal(
      report.sizeMismatches[0].fileId,
      uploaded.id
    );
    assert.equal(report.summary.healthy, false);
  } finally {
    await cleanup(env);
  }
});

await test("detects leftover temporary files", async () => {
  const env = await createEnvironment();

  try {
    await mkdir(env.storagePath, { recursive: true });

    await writeFile(
      join(env.storagePath, "unfinished-upload.tmp"),
      Buffer.from("temporary")
    );

    const report = await env.integrity.audit();

    assert.equal(report.summary.temporaryFiles, 1);
    assert.ok(
      report.temporaryFiles.includes("unfinished-upload.tmp")
    );
    assert.equal(report.summary.healthy, false);
  } finally {
    await cleanup(env);
  }
});

await test("detects unsafe stored filenames without opening them", async () => {
  const env = await createEnvironment();

  try {
    env.fileStorage.database.prepare(`
      INSERT INTO stored_files (
        id,
        owner_id,
        project_id,
        original_name,
        stored_name,
        content_type,
        size,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "unsafe-test-id",
      "integrity-test-owner",
      "integrity-test-project",
      "unsafe.txt",
      "../outside-file.txt",
      "text/plain",
      10,
      new Date().toISOString()
    );

    const report = await env.integrity.audit();

    assert.equal(report.summary.invalidStoredNames, 1);
    assert.equal(
      report.invalidStoredNames[0].fileId,
      "unsafe-test-id"
    );
    assert.equal(report.summary.healthy, false);
  } finally {
    await cleanup(env);
  }
});

await test("does not modify database records during an audit", async () => {
  const env = await createEnvironment();

  try {
    const uploaded = await uploadSample(env.fileStorage);

    const before = env.fileStorage.database.prepare(`
      SELECT COUNT(*) AS count
      FROM stored_files
    `).get().count;

    await env.integrity.audit();

    const after = env.fileStorage.database.prepare(`
      SELECT COUNT(*) AS count
      FROM stored_files
    `).get().count;

    assert.equal(before, 1);
    assert.equal(after, before);
    assert.ok(env.fileStorage.getFile(
      uploaded.ownerId,
      uploaded.projectId,
      uploaded.id
    ));
  } finally {
    await cleanup(env);
  }
});

console.log("\nBALABASE FILE STORAGE INTEGRITY RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  console.error("\nFILE STORAGE INTEGRITY TESTS FAILED");
  process.exitCode = 1;
} else {
  console.log("\nALL FILE STORAGE INTEGRITY TESTS PASSED");
}
