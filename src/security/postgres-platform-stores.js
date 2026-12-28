/*
 * BALABASE POSTGRESQL PLATFORM STORES
 * User, session and project persistence on one injected PostgreSQL pool.
 * Credentials are never read from the environment by this module.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";
import { SessionStore } from "./session-store.js";
import { runPostgresWriteTransaction } from "../storage/postgres-commit-ledger.js";

function validatePool(pool) {
  if (!pool || typeof pool.query !== "function" ||
      typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with query() and connect() is required.");
  }
}
function schema(value = "balabase") {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{0,62}$/.test(value)) {
    throw new TypeError("Invalid PostgreSQL schema name.");
  }
  return '"' + value + '"';
}
function requiredId(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 || value.includes("/")) {
    const error = new TypeError("Invalid " + label + ".");
    error.code = "INVALID_IDENTIFIER";
    throw error;
  }
  return value.trim();
}
function email(value) {
  if (typeof value !== "string") throw Object.assign(new TypeError("Invalid email."), {code:"INVALID_EMAIL"});
  const normalized = value.trim().toLowerCase();
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw Object.assign(new TypeError("Invalid email."), {code:"INVALID_EMAIL"});
  }
  return normalized;
}
function passwordHash(value) {
  if (typeof value !== "string" || !/^balabase-scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(value)) {
    throw Object.assign(new TypeError("Invalid password hash."), {code:"INVALID_PASSWORD_HASH"});
  }
}
function publicUser(row) {
  if (!row) return null;
  const verifiedAt = row.email_verified_at === null ? null : Number(row.email_verified_at);
  return {id:row.id,email:row.email,status:row.status,
    emailVerified:verifiedAt !== null,emailVerifiedAt:verifiedAt,
    createdAt:Number(row.created_at),updatedAt:Number(row.updated_at)};
}
function projectRow(row) {
  if (!row) return null;
  return {...row,created_at:Number(row.created_at),updated_at:Number(row.updated_at)};
}
function memberRow(row) {
  if (!row) return null;
  return {...row,created_at:Number(row.created_at)};
}

async function ensurePlatformUsersTable(pool, schemaSql) {
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schemaSql}`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ${schemaSql}."users" (
    id TEXT PRIMARY KEY,email TEXT NOT NULL,normalized_email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active'
      CHECK(status IN ('active','disabled')),
    email_verified_at BIGINT,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL
  )`);
}

async function ensureCascadeForeignKey(pool, schemaSql, tableName, constraintName, columnName, referencedTable) {
  const tableSql = `${schemaSql}."${tableName}"`;
  await pool.query(`DO $balabase$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = '${constraintName}'
          AND conrelid = '${tableSql}'::regclass
      ) THEN
        ALTER TABLE ${tableSql}
          ADD CONSTRAINT "${constraintName}"
          FOREIGN KEY (${columnName})
          REFERENCES ${schemaSql}."${referencedTable}"(id)
          ON DELETE CASCADE NOT VALID;
      END IF;
    END
  $balabase$`);
  await pool.query(`ALTER TABLE ${tableSql}
    VALIDATE CONSTRAINT "${constraintName}"`);
}

class PostgresStoreBase {
  constructor({pool,schemaName="balabase"}={}) {
    validatePool(pool);
    this.pool=pool;
    this.schemaName=schemaName;
    this.schemaSql=schema(schemaName);
    this.ready=null;
    this.closed=false;
  }
  async ensureReady() {
    if (this.closed) throw Object.assign(new Error("Store is closed."),{code:"STORE_CLOSED"});
    if (!this.ready) this.ready=this.initialize().catch(error=>{this.ready=null;throw error;});
    return this.ready;
  }
  async query(sql,values=[]) { await this.ensureReady(); return this.pool.query(sql,values); }
  async write(callback) {
    await this.ensureReady();
    return runPostgresWriteTransaction({pool:this.pool,schemaName:this.schemaName,callback});
  }
  async initialize() { throw new Error("initialize() must be implemented."); }
  async checkConnection() {
    try { await this.query("SELECT 1 AS connected"); return true; }
    catch { return false; }
  }
  close() { this.closed=true; return true; }
}

export class PostgresUserStore extends PostgresStoreBase {
  async initialize() {
    await ensurePlatformUsersTable(this.pool, this.schemaSql);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_users_status ON ${this.schemaSql}."users"(status)`);
  }
  async createUser({email:address,passwordHash:hash}={}) {
    const normalized=email(address); passwordHash(hash);
    const now=Date.now(), id=randomUUID();
    try {
      const r=await this.write(client=>client.query(`INSERT INTO ${this.schemaSql}."users"
        (id,email,normalized_email,password_hash,status,created_at,updated_at)
        VALUES($1,$2,$3,$4,'active',$5,$5) RETURNING *`,
        [id,address.trim(),normalized,hash,now]));
      return publicUser(r.rows[0]);
    } catch(error) {
      if(error.code==="23505") throw Object.assign(new Error("An account with this email already exists."),{code:"EMAIL_ALREADY_EXISTS"});
      throw error;
    }
  }
  async getUserById(id) {
    requiredId(id,"user ID");
    const r=await this.query(`SELECT id,email,status,email_verified_at,created_at,updated_at
      FROM ${this.schemaSql}."users" WHERE id=$1`,[id]);
    return publicUser(r.rows[0]);
  }
  async getUserByEmail(address) {
    const normalized=email(address);
    const r=await this.query(`SELECT id,email,status,email_verified_at,created_at,updated_at
      FROM ${this.schemaSql}."users" WHERE normalized_email=$1`,[normalized]);
    return publicUser(r.rows[0]);
  }
  async getCredentialByEmail(address) {
    const normalized=email(address);
    const r=await this.query(`SELECT id,email,password_hash,status
      FROM ${this.schemaSql}."users" WHERE normalized_email=$1`,[normalized]);
    return r.rows[0] || null;
  }
  async updatePasswordHash(id,hash) {
    requiredId(id,"user ID"); passwordHash(hash);
    const r=await this.write(client=>client.query(`UPDATE ${this.schemaSql}."users"
      SET password_hash=$1,updated_at=$2 WHERE id=$3 RETURNING id`,[hash,Date.now(),id]));
    if(!r.rowCount) throw Object.assign(new Error("User account was not found."),{code:"USER_NOT_FOUND"});
    return this.getUserById(id);
  }
  async updateStatus(id,status) {
    requiredId(id,"user ID");
    if(!["active","disabled"].includes(status)) throw Object.assign(new Error("Invalid status."),{code:"INVALID_STATUS"});
    const r=await this.write(client=>client.query(`UPDATE ${this.schemaSql}."users"
      SET status=$1,updated_at=$2 WHERE id=$3 RETURNING id`,[status,Date.now(),id]));
    if(!r.rowCount) throw Object.assign(new Error("User account was not found."),{code:"USER_NOT_FOUND"});
    return this.getUserById(id);
  }
  async verifyEmail(id) {
    requiredId(id,"user ID"); const now=Date.now();
    const r=await this.write(client=>client.query(`UPDATE ${this.schemaSql}."users"
      SET email_verified_at=$1,updated_at=$1 WHERE id=$2 RETURNING id`,[now,id]));
    if(!r.rowCount) throw Object.assign(new Error("User account was not found."),{code:"USER_NOT_FOUND"});
    return this.getUserById(id);
  }
  async deleteUser(id) {
    requiredId(id,"user ID");
    const r=await this.write(client=>client.query(`DELETE FROM ${this.schemaSql}."users" WHERE id=$1`,[id]));
    return r.rowCount===1;
  }
}

export class PostgresSessionStore extends SessionStore {
  constructor(options={}) {
    super();
    validatePool(options.pool);
    this.pool=options.pool;
    this.schemaName=options.schemaName || "balabase";
    this.schemaSql=schema(this.schemaName);
    this.ready=null; this.closed=false;
  }
  async ensureReady() {
    if(this.closed) throw Object.assign(new Error("Store is closed."),{code:"STORE_CLOSED"});
    if(!this.ready)this.ready=(async()=>{
      await ensurePlatformUsersTable(this.pool, this.schemaSql);
      await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schemaSql}."sessions" (
        token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        CONSTRAINT fk_sessions_user FOREIGN KEY(user_id)
          REFERENCES ${this.schemaSql}."users"(id) ON DELETE CASCADE)`);
      await ensureCascadeForeignKey(this.pool, this.schemaSql, "sessions", "fk_sessions_user", "user_id", "users");
            await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON ${this.schemaSql}."sessions"(user_id)`);
      await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON ${this.schemaSql}."sessions"(expires_at)`);
    })().catch(error=>{this.ready=null;throw error;});
    return this.ready;
  }
  async query(sql,values=[]) { await this.ensureReady(); return this.pool.query(sql,values); }
  async write(callback) {
    await this.ensureReady();
    return runPostgresWriteTransaction({pool:this.pool,schemaName:this.schemaName,callback});
  }
  async create(tokenHash,session) {
    if(typeof tokenHash!=="string"||! /^[a-f0-9]{64}$/i.test(tokenHash)) throw new TypeError("Invalid session token hash.");
    requiredId(session?.userId,"user ID");
    const created=Date.parse(session.createdAt), expires=Date.parse(session.expiresAt);
    if(!Number.isFinite(created)||!Number.isFinite(expires)||expires<=created) throw new TypeError("Invalid session timestamps.");
    await this.write(async client=>{
      await client.query(`DELETE FROM ${this.schemaSql}."sessions" WHERE expires_at <= NOW()`);
      await client.query(`INSERT INTO ${this.schemaSql}."sessions"(token_hash,user_id,created_at,expires_at)
        VALUES($1,$2,$3,$4)`,[tokenHash,session.userId,new Date(created).toISOString(),new Date(expires).toISOString()]);
    });
    return true;
  }
  async get(tokenHash) {
    if(typeof tokenHash!=="string"||! /^[a-f0-9]{64}$/i.test(tokenHash)) throw new TypeError("Invalid session token hash.");
    const r=await this.query(`SELECT user_id,created_at,expires_at FROM ${this.schemaSql}."sessions" WHERE token_hash=$1`,[tokenHash]);
    const row=r.rows[0]; if(!row) return null;
    if(Date.parse(row.expires_at)<=Date.now()) { await this.delete(tokenHash); return null; }
    return {userId:row.user_id,createdAt:new Date(row.created_at).toISOString(),expiresAt:new Date(row.expires_at).toISOString(),revoked:false};
  }
  async delete(tokenHash) {
    if(typeof tokenHash!=="string"||! /^[a-f0-9]{64}$/i.test(tokenHash)) throw new TypeError("Invalid session token hash.");
    const r=await this.write(client=>client.query(`DELETE FROM ${this.schemaSql}."sessions" WHERE token_hash=$1`,[tokenHash]));
    return r.rowCount>0;
  }
  async deleteAllForUser(userId) {
    requiredId(userId,"user ID");
    await this.write(client=>client.query(`DELETE FROM ${this.schemaSql}."sessions" WHERE user_id=$1`,[userId]));
    return true;
  }
  async checkConnection() { try { await this.query("SELECT 1 AS connected"); return true; } catch { return false; } }
  close() { this.closed=true; return true; }
}

export class PostgresProjectStore extends PostgresStoreBase {
  async initialize() {
    await ensurePlatformUsersTable(this.pool, this.schemaSql);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schemaSql}."projects" (
      id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_user_id TEXT NOT NULL,
      created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,
      CONSTRAINT fk_projects_owner FOREIGN KEY(owner_user_id)
        REFERENCES ${this.schemaSql}."users"(id) ON DELETE CASCADE)`);
    await ensureCascadeForeignKey(this.pool, this.schemaSql, "projects", "fk_projects_owner", "owner_user_id", "users");
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.schemaSql}."project_members" (
      project_id TEXT NOT NULL,user_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
      created_at BIGINT NOT NULL,PRIMARY KEY(project_id,user_id),
      FOREIGN KEY(project_id) REFERENCES ${this.schemaSql}."projects"(id) ON DELETE CASCADE,
      CONSTRAINT fk_project_members_user FOREIGN KEY(user_id)
        REFERENCES ${this.schemaSql}."users"(id) ON DELETE CASCADE)`);
    await ensureCascadeForeignKey(this.pool, this.schemaSql, "project_members", "fk_project_members_user", "user_id", "users");
        await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_project_members_user ON ${this.schemaSql}."project_members"(user_id)`);
  }
  async getProject(id) {
    requiredId(id,"project ID");
    const r=await this.query(`SELECT * FROM ${this.schemaSql}."projects" WHERE id=$1`,[id]);
    return projectRow(r.rows[0]);
  }
  async getMember(projectId,userId) {
    requiredId(projectId,"project ID"); requiredId(userId,"user ID");
    const r=await this.query(`SELECT * FROM ${this.schemaSql}."project_members" WHERE project_id=$1 AND user_id=$2`,[projectId,userId]);
    return memberRow(r.rows[0]);
  }
  async createProject({name,ownerUserId}={}) {
    requiredId(ownerUserId,"owner user ID");
    if(typeof name!=="string"||!name.trim()||name.trim().length>100) throw Object.assign(new Error("Invalid project name."),{code:"INVALID_PROJECT_NAME"});
    const id=randomUUID(), now=Date.now();
    await this.write(async client=>{
      await client.query(`INSERT INTO ${this.schemaSql}."projects"(id,name,owner_user_id,created_at,updated_at) VALUES($1,$2,$3,$4,$4)`,[id,name.trim(),ownerUserId,now]);
      await client.query(`INSERT INTO ${this.schemaSql}."project_members"(project_id,user_id,role,created_at) VALUES($1,$2,'owner',$3)`,[id,ownerUserId,now]);
    });
    return this.getProject(id);
  }
  async listProjectsByOwner(ownerUserId) {
    requiredId(ownerUserId,"owner user ID");
    const r=await this.query(`SELECT * FROM ${this.schemaSql}."projects" WHERE owner_user_id=$1 ORDER BY created_at DESC`,[ownerUserId]);
    return r.rows.map(projectRow);
  }
  async listProjectsForMember(userId) {
    requiredId(userId,"user ID");
    const r=await this.query(`SELECT p.*,m.role FROM ${this.schemaSql}."project_members" m
      JOIN ${this.schemaSql}."projects" p ON p.id=m.project_id
      WHERE m.user_id=$1 ORDER BY p.created_at DESC`,[userId]);
    return r.rows.map(row=>({...projectRow(row),role:row.role}));
  }
  async addMember(projectId,ownerUserId,memberUserId,role) {
    requiredId(projectId,"project ID"); requiredId(ownerUserId,"owner user ID"); requiredId(memberUserId,"member user ID");
    if(!["editor","viewer"].includes(role)) throw Object.assign(new Error("Invalid membership role."),{code:"INVALID_PROJECT_ROLE"});
    const p=await this.getProject(projectId);
    if(!p||p.owner_user_id!==ownerUserId) throw Object.assign(new Error("Project access denied."),{code:"PROJECT_ACCESS_DENIED"});
    if(memberUserId===ownerUserId) throw Object.assign(new Error("Owner is already a member."),{code:"OWNER_ALREADY_EXISTS"});
    const r=await this.write(client=>client.query(`INSERT INTO ${this.schemaSql}."project_members"(project_id,user_id,role,created_at)
      VALUES($1,$2,$3,$4) RETURNING *`,[projectId,memberUserId,role,Date.now()]));
    return memberRow(r.rows[0]);
  }
  async listMembers(projectId,requestingUserId) {
    const p=await this.getProject(projectId);
    if(!p) throw Object.assign(new Error("Project not found."),{code:"PROJECT_NOT_FOUND"});
    if(p.owner_user_id!==requestingUserId && !await this.getMember(projectId,requestingUserId)) throw Object.assign(new Error("Project access denied."),{code:"PROJECT_ACCESS_DENIED"});
    const r=await this.query(`SELECT user_id,role,created_at FROM ${this.schemaSql}."project_members" WHERE project_id=$1 ORDER BY created_at ASC`,[projectId]);
    return r.rows.map(memberRow);
  }
  async changeMemberRole(projectId,ownerUserId,memberUserId,newRole) {
    if(!["editor","viewer"].includes(newRole)) throw Object.assign(new Error("Invalid membership role."),{code:"INVALID_PROJECT_ROLE"});
    const p=await this.getProject(projectId);
    if(!p||p.owner_user_id!==ownerUserId) throw Object.assign(new Error("Project access denied."),{code:"PROJECT_ACCESS_DENIED"});
    if(memberUserId===ownerUserId) throw Object.assign(new Error("Owner role is protected."),{code:"OWNER_ROLE_PROTECTED"});
    const r=await this.write(client=>client.query(`UPDATE ${this.schemaSql}."project_members" SET role=$1 WHERE project_id=$2 AND user_id=$3 RETURNING *`,[newRole,projectId,memberUserId]));
    if(!r.rowCount) throw Object.assign(new Error("Member not found."),{code:"MEMBER_NOT_FOUND"});
    return memberRow(r.rows[0]);
  }
  async removeMember(projectId,ownerUserId,memberUserId) {
    const p=await this.getProject(projectId);
    if(!p||p.owner_user_id!==ownerUserId||memberUserId===ownerUserId) throw Object.assign(new Error("Project access denied."),{code:"PROJECT_ACCESS_DENIED"});
    const r=await this.write(client=>client.query(`DELETE FROM ${this.schemaSql}."project_members" WHERE project_id=$1 AND user_id=$2`,[projectId,memberUserId]));
    if(!r.rowCount) throw Object.assign(new Error("Member not found."),{code:"MEMBER_NOT_FOUND"});
    return {success:true,projectId,userId:memberUserId};
  }
  async updateProjectName(projectId,ownerUserId,name) {
    if(typeof name!=="string"||!name.trim()||name.trim().length>100) throw Object.assign(new Error("Invalid project name."),{code:"INVALID_PROJECT_NAME"});
    const p=await this.getProject(projectId);
    if(!p||p.owner_user_id!==ownerUserId) throw Object.assign(new Error("Project access denied."),{code:"PROJECT_ACCESS_DENIED"});
    await this.write(client=>client.query(`UPDATE ${this.schemaSql}."projects" SET name=$1,updated_at=$2 WHERE id=$3`,[name.trim(),Date.now(),projectId]));
    return this.getProject(projectId);
  }
  async deleteProject(projectId,ownerUserId) {
    const p=await this.getProject(projectId);
    if(!p||p.owner_user_id!==ownerUserId) throw Object.assign(new Error("Project access denied."),{code:"PROJECT_ACCESS_DENIED"});
    await this.write(client=>client.query(`DELETE FROM ${this.schemaSql}."projects" WHERE id=$1`,[projectId]));
    return {success:true,projectId};
  }
}
