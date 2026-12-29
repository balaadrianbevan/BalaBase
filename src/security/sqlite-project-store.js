
/*
 * BALABASE SQLITE PROJECT STORE
 * Module: Project Ownership and Membership Storage
 * Version: 1.0.1
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Purpose:
 * Store project ownership and membership independently
 * using SQLite.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { SQLiteCommittedWriteWatermark } from "../storage/sqlite-committed-write-watermark.js";
import { runSQLiteCommittedWrite } from "../storage/sqlite-committed-write-operation.js";

export class ProjectStoreError extends Error {
  constructor(message, code = "PROJECT_STORE_ERROR") {
    super(message);
    this.name = "ProjectStoreError";
    this.code = code;
  }
}

export class SQLiteProjectStore {
  constructor(databasePath = "./data/balabase-projects.sqlite") {
    if (
      typeof databasePath !== "string" ||
      databasePath.trim() === ""
    ) {
      throw new ProjectStoreError(
        "A valid database path is required.",
        "INVALID_DATABASE_PATH"
      );
    }

    const directory = path.dirname(databasePath);

    mkdirSync(directory, {
      recursive: true,
      mode: 0o700
    });

    this.db = new DatabaseSync(databasePath);

    try {
      chmodSync(databasePath, 0o600);
    } catch {
      // File permissions may be controlled by the host.
    }

    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        owner_user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_projects_owner
      ON projects(owner_user_id);

      CREATE TABLE IF NOT EXISTS project_members (
        project_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL
          CHECK(role IN ('owner', 'editor', 'viewer')),
        created_at INTEGER NOT NULL,

        PRIMARY KEY(project_id, user_id),

        FOREIGN KEY(project_id)
          REFERENCES projects(id)
          ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS
        idx_project_members_user
      ON project_members(user_id);
    `);

    this.watermark = new SQLiteCommittedWriteWatermark(this.db);

    this.insertProject = this.db.prepare(`
      INSERT INTO projects (
        id, name, owner_user_id, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?)
    `);

    this.findProject = this.db.prepare(`
      SELECT * FROM projects WHERE id = ?
    `);

    this.findProjectsByOwner = this.db.prepare(`
      SELECT * FROM projects
      WHERE owner_user_id = ?
      ORDER BY created_at DESC
    `);

    this.findProjectsForMember = this.db.prepare(`
      SELECT projects.*, project_members.role
      FROM project_members
      INNER JOIN projects
        ON projects.id = project_members.project_id
      WHERE project_members.user_id = ?
      ORDER BY projects.created_at DESC
    `);

    this.updateProjectStatement = this.db.prepare(`
      UPDATE projects
      SET name = ?, updated_at = ?
      WHERE id = ?
    `);

    this.deleteProjectStatement = this.db.prepare(`
      DELETE FROM projects WHERE id = ?
    `);

    this.insertMember = this.db.prepare(`
      INSERT INTO project_members (
        project_id, user_id, role, created_at
      )
      VALUES (?, ?, ?, ?)
    `);

    this.findMember = this.db.prepare(`
      SELECT * FROM project_members
      WHERE project_id = ? AND user_id = ?
    `);

    this.findMembers = this.db.prepare(`
      SELECT user_id, role, created_at
      FROM project_members
      WHERE project_id = ?
      ORDER BY created_at ASC
    `);

    this.updateMemberRole = this.db.prepare(`
      UPDATE project_members
      SET role = ?
      WHERE project_id = ? AND user_id = ?
    `);

    // Keep the SQL statement separate from the method.
    this.removeMemberStatement = this.db.prepare(`
      DELETE FROM project_members
      WHERE project_id = ? AND user_id = ?
    `);
  }

  validateId(value, label) {
    if (
      typeof value !== "string" ||
      value.trim() === "" ||
      value.length > 128
    ) {
      throw new ProjectStoreError(
        `Invalid ${label}.`,
        "INVALID_IDENTIFIER"
      );
    }
  }

  validateName(name) {
    if (
      typeof name !== "string" ||
      name.trim().length < 1 ||
      name.trim().length > 100
    ) {
      throw new ProjectStoreError(
        "Project name must contain between 1 and 100 characters.",
        "INVALID_PROJECT_NAME"
      );
    }

    return name.trim();
  }

  validateRole(role) {
    if (!["owner", "editor", "viewer"].includes(role)) {
      throw new ProjectStoreError(
        "Invalid project role.",
        "INVALID_PROJECT_ROLE"
      );
    }

    return role;
  }

  createProject({ name, ownerUserId }) {
    this.validateId(ownerUserId, "owner user ID");

    const cleanName = this.validateName(name);
    const id = randomUUID();
    const now = Date.now();

    try {
      return runSQLiteCommittedWrite(this.db, this.watermark, () => {
        this.insertProject.run(id, cleanName, ownerUserId, now, now);
        this.insertMember.run(id, ownerUserId, "owner", now);
        return this.findProject.get(id);
      });
    } catch {
      throw new ProjectStoreError(
        "Unable to create project.",
        "PROJECT_CREATION_FAILED"
      );
    }
  }

  getProject(projectId) {
    this.validateId(projectId, "project ID");
    return this.findProject.get(projectId) || null;
  }

  listProjectsByOwner(ownerUserId) {
    this.validateId(ownerUserId, "owner user ID");
    return this.findProjectsByOwner.all(ownerUserId);
  }

  listProjectsForMember(userId) {
    this.validateId(userId, "user ID");
    return this.findProjectsForMember.all(userId);
  }

  updateProjectName(projectId, ownerUserId, name) {
    this.validateId(projectId, "project ID");
    this.validateId(ownerUserId, "owner user ID");

    const cleanName = this.validateName(name);
    const project = this.getProject(projectId);

    if (!project || project.owner_user_id !== ownerUserId) {
      throw new ProjectStoreError(
        "Project not found or ownership not verified.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    runSQLiteCommittedWrite(this.db, this.watermark, () =>
      this.updateProjectStatement.run(cleanName, Date.now(), projectId)
    );
    return this.getProject(projectId);
  }

  deleteProject(projectId, ownerUserId) {
    this.validateId(projectId, "project ID");
    this.validateId(ownerUserId, "owner user ID");

    const project = this.getProject(projectId);

    if (!project || project.owner_user_id !== ownerUserId) {
      throw new ProjectStoreError(
        "Project not found or ownership not verified.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    runSQLiteCommittedWrite(this.db, this.watermark, () =>
      this.deleteProjectStatement.run(projectId)
    );
    return { success: true, projectId };
  }

  addMember(projectId, ownerUserId, memberUserId, role) {
    this.validateId(projectId, "project ID");
    this.validateId(ownerUserId, "owner user ID");
    this.validateId(memberUserId, "member user ID");

    const cleanRole = this.validateRole(role);
    const project = this.getProject(projectId);

    if (!project || project.owner_user_id !== ownerUserId) {
      throw new ProjectStoreError(
        "Only the project owner can add members.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    if (memberUserId === ownerUserId) {
      throw new ProjectStoreError(
        "The owner is already a project member.",
        "OWNER_ALREADY_EXISTS"
      );
    }

    if (this.findMember.get(projectId, memberUserId)) {
      throw new ProjectStoreError(
        "This user is already a project member.",
        "MEMBER_ALREADY_EXISTS"
      );
    }

    runSQLiteCommittedWrite(this.db, this.watermark, () =>
      this.insertMember.run(projectId, memberUserId, cleanRole, Date.now())
    );
    return this.findMember.get(projectId, memberUserId);
  }

  getMember(projectId, userId) {
    this.validateId(projectId, "project ID");
    this.validateId(userId, "user ID");

    return this.findMember.get(projectId, userId) || null;
  }

  listMembers(projectId, requestingUserId) {
    this.validateId(projectId, "project ID");
    this.validateId(requestingUserId, "requesting user ID");

    const project = this.getProject(projectId);

    if (!project) {
      throw new ProjectStoreError(
        "Project not found.",
        "PROJECT_NOT_FOUND"
      );
    }

    if (!this.getMember(projectId, requestingUserId)) {
      throw new ProjectStoreError(
        "You are not a member of this project.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    return this.findMembers.all(projectId);
  }

  changeMemberRole(
    projectId, ownerUserId, memberUserId, newRole
  ) {
    this.validateId(projectId, "project ID");
    this.validateId(ownerUserId, "owner user ID");
    this.validateId(memberUserId, "member user ID");

    const cleanRole = this.validateRole(newRole);
    const project = this.getProject(projectId);

    if (!project || project.owner_user_id !== ownerUserId) {
      throw new ProjectStoreError(
        "Only the project owner can change member roles.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    if (memberUserId === ownerUserId) {
      throw new ProjectStoreError(
        "The project owner's role cannot be changed.",
        "OWNER_ROLE_PROTECTED"
      );
    }

    if (!this.getMember(projectId, memberUserId)) {
      throw new ProjectStoreError(
        "Project member not found.",
        "MEMBER_NOT_FOUND"
      );
    }

    runSQLiteCommittedWrite(this.db, this.watermark, () =>
      this.updateMemberRole.run(cleanRole, projectId, memberUserId)
    );
    return this.getMember(projectId, memberUserId);
  }

  removeMember(projectId, ownerUserId, memberUserId) {
    this.validateId(projectId, "project ID");
    this.validateId(ownerUserId, "owner user ID");
    this.validateId(memberUserId, "member user ID");

    const project = this.getProject(projectId);

    if (!project || project.owner_user_id !== ownerUserId) {
      throw new ProjectStoreError(
        "Only the project owner can remove members.",
        "PROJECT_ACCESS_DENIED"
      );
    }

    if (memberUserId === ownerUserId) {
      throw new ProjectStoreError(
        "The project owner cannot remove themselves.",
        "OWNER_PROTECTED"
      );
    }

    runSQLiteCommittedWrite(this.db, this.watermark, () => {
      const result = this.removeMemberStatement.run(projectId, memberUserId);
      if (Number(result.changes) === 0) {
        throw new ProjectStoreError("Project member not found.", "MEMBER_NOT_FOUND");
      }
      return result;
    });

    return {
      success: true,
      projectId,
      userId: memberUserId
    };
  }

  checkConnection() {
    try {
      this.db.prepare("SELECT 1").get();

      return {
        success: true,
        message: "BalaBase project store is connected."
      };
    } catch {
      return {
        success: false,
        message: "Project store connection failed."
      };
    }
  }

  close() {
    this.db.close();
  }
}
