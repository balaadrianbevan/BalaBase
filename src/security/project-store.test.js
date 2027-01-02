/*
 * BALABASE PROJECT STORE TESTS
 * Module: SQLite Project Ownership and Membership Tests
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync
} from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  SQLiteProjectStore,
  ProjectStoreError
} from "./sqlite-project-store.js";

let passed = 0;
let failed = 0;

const temporaryDirectory = mkdtempSync(
  path.join(os.tmpdir(), "balabase-project-tests-")
);

const databasePath = path.join(
  temporaryDirectory,
  "projects.sqlite"
);

const store = new SQLiteProjectStore(databasePath);

function test(name, callback) {
  try {
    callback();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

const ownerId = "user-owner-001";
const editorId = "user-editor-001";
const viewerId = "user-viewer-001";

let projectId;

test("Connect to the SQLite project store", () => {
  assert.equal(store.checkConnection().success, true);
  assert.equal(store.db.prepare("PRAGMA synchronous").get().synchronous, 2);
  assert.equal(store.db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  assert.equal(store.db.prepare("PRAGMA wal_autocheckpoint").get().wal_autocheckpoint, 1000);
  assert.equal(Object.values(store.db.prepare("PRAGMA quick_check(1)").get())[0], "ok");
});

test("Create a project with its owner", () => {
  const project = store.createProject({
    name: "BalaBase Database",
    ownerUserId: ownerId
  });

  assert.ok(project.id);
  assert.equal(project.name, "BalaBase Database");
  assert.equal(project.owner_user_id, ownerId);

  projectId = project.id;
});

test("Automatically register the owner as a member", () => {
  const member = store.getMember(projectId, ownerId);

  assert.ok(member);
  assert.equal(member.role, "owner");
});

test("Retrieve a project by ID", () => {
  const project = store.getProject(projectId);

  assert.equal(project.id, projectId);
});

test("List projects belonging to an owner", () => {
  const projects = store.listProjectsByOwner(ownerId);

  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, projectId);
});

test("List projects available to a member", () => {
  const projects = store.listProjectsForMember(ownerId);

  assert.equal(projects.length, 1);
  assert.equal(projects[0].role, "owner");
});

test("Reject an empty project name", () => {
  assert.throws(
    () => store.createProject({
      name: "",
      ownerUserId: ownerId
    }),
    ProjectStoreError
  );
});

test("Reject an invalid owner ID", () => {
  assert.throws(
    () => store.createProject({
      name: "Invalid Project",
      ownerUserId: ""
    }),
    ProjectStoreError
  );
});

test("Update a project name as its owner", () => {
  const updated = store.updateProjectName(
    projectId,
    ownerId,
    "BalaBase Cloud Database"
  );

  assert.equal(updated.name, "BalaBase Cloud Database");
});

test("Reject project updates by another user", () => {
  assert.throws(
    () => store.updateProjectName(
      projectId,
      editorId,
      "Unauthorized Change"
    ),
    ProjectStoreError
  );
});

test("Add an editor to a project", () => {
  const member = store.addMember(
    projectId,
    ownerId,
    editorId,
    "editor"
  );

  assert.equal(member.user_id, editorId);
  assert.equal(member.role, "editor");
});

test("Add a viewer to a project", () => {
  const member = store.addMember(
    projectId,
    ownerId,
    viewerId,
    "viewer"
  );

  assert.equal(member.user_id, viewerId);
  assert.equal(member.role, "viewer");
});

test("Reject duplicate project membership", () => {
  assert.throws(
    () => store.addMember(
      projectId,
      ownerId,
      editorId,
      "viewer"
    ),
    ProjectStoreError
  );
});

test("Reject invalid membership roles", () => {
  assert.throws(
    () => store.addMember(
      projectId,
      ownerId,
      "user-invalid",
      "administrator"
    ),
    ProjectStoreError
  );
});

test("Reject unauthorized member invitations", () => {
  assert.throws(
    () => store.addMember(
      projectId,
      editorId,
      "user-new",
      "viewer"
    ),
    ProjectStoreError
  );
});

test("List project members as an existing member", () => {
  const members = store.listMembers(projectId, ownerId);

  assert.equal(members.length, 3);
});

test("Reject member listing by a non-member", () => {
  assert.throws(
    () => store.listMembers(projectId, "outsider"),
    ProjectStoreError
  );
});

test("Change a member's role", () => {
  const updated = store.changeMemberRole(
    projectId,
    ownerId,
    editorId,
    "viewer"
  );

  assert.equal(updated.role, "viewer");
});

test("Protect the owner's role", () => {
  assert.throws(
    () => store.changeMemberRole(
      projectId,
      ownerId,
      ownerId,
      "viewer"
    ),
    ProjectStoreError
  );
});

test("Remove a project member", () => {
  const result = store.removeMember(
    projectId,
    ownerId,
    viewerId
  );

  assert.equal(result.success, true);
  assert.equal(store.getMember(projectId, viewerId), null);
});

test("Reject removal of the project owner", () => {
  assert.throws(
    () => store.removeMember(
      projectId,
      ownerId,
      ownerId
    ),
    ProjectStoreError
  );
});

test("Reject deletion by someone other than the owner", () => {
  assert.throws(
    () => store.deleteProject(projectId, editorId),
    ProjectStoreError
  );
});

test("Delete a project as its owner", () => {
  const result = store.deleteProject(projectId, ownerId);

  assert.equal(result.success, true);
  assert.equal(store.getProject(projectId), null);
});

store.close();

rmSync(temporaryDirectory, {
  recursive: true,
  force: true
});

console.log("\nPROJECT STORE TEST SUMMARY");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL PROJECT STORE TESTS PASSED.");
     }
