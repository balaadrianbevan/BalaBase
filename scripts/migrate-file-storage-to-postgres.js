/*
 * BALABASE FILE STORAGE SQLITE -> POSTGRESQL MIGRATION
 * Safe, additive, restartable migration. Source databases are never
 * modified or deleted. Default mode is a read-only dry run.
 * Apply only during a maintenance window with uploads paused.
 * FOR THE GLORY OF YAHUAH
 */
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import { resolve } from "node:path";
import { verifyLocalFileObjects } from "./file-storage-source-verifier.js";
import {
  PostgresFileMetadataStore,
  PostgresFileStorageQuota
} from "../src/storage/postgres-file-storage.js";

const apply = process.argv.includes("--apply");
const connectionString = process.env.BALABASE_POSTGRES_URL;
const schemaName = process.env.BALABASE_POSTGRES_SCHEMA || "balabase";
const metadataPath = resolve(process.env.BALABASE_FILES_DATABASE_PATH || "./data/balabase-files.sqlite");
const quotaPath = resolve(process.env.BALABASE_FILE_QUOTAS_DATABASE_PATH || "./data/balabase-file-quotas.sqlite");

if (!connectionString) throw new Error("BALABASE_POSTGRES_URL is required.");
if (!/^[a-z][a-z0-9_]{0,62}$/.test(schemaName)) throw new Error("Invalid PostgreSQL schema name.");
if (process.env.NODE_ENV === "production" && process.env.BALABASE_ALLOW_STORAGE_MIGRATION !== "true")
  throw new Error("Production migration requires the explicit BALABASE_ALLOW_STORAGE_MIGRATION=true gate.");
if (apply && process.env.BALABASE_MIGRATION_WRITES_PAUSED !== "true")
  throw new Error("Apply mode requires BALABASE_MIGRATION_WRITES_PAUSED=true after uploads are paused.");

const metadataDb = new DatabaseSync(metadataPath, { readOnly: true });
const quotaDb = new DatabaseSync(quotaPath, { readOnly: true });
const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000 });
const q = name => `"${schemaName}"."${name}"`;

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
function readRows(db, table) {
  if (!hasTable(db, table)) throw new Error(`Source table ${table} is missing.`);
  return db.prepare(`SELECT * FROM "${table}"`).all();
}
function sameNumber(a,b) { return Number(a) === Number(b); }
function sameTime(a,b) { return new Date(a).getTime() === new Date(b).getTime(); }

const metadataRows = readRows(metadataDb, "stored_files");
const fileContentStoragePath = resolve(process.env.BALABASE_FILES_STORAGE_PATH || "./data/balabase-files");
const fileContentVerification = await verifyLocalFileObjects({ metadataRows, storagePath: fileContentStoragePath });
const quotaTables = [
  "project_file_quotas","project_file_usage","owner_file_quotas","file_upload_reservations"
];
const quotaRows = Object.fromEntries(quotaTables.map(name=>[name,readRows(quotaDb,name)]));
const reservationColumns=quotaDb.prepare("PRAGMA table_info(file_upload_reservations)").all();
if(!reservationColumns.some(column=>column.name==="expires_at") ||
  quotaRows.file_upload_reservations.some(row=>!row.expires_at))
  throw new Error("SQLite upload reservations must have valid expiry timestamps before migration.");

// Refuse to copy inconsistent accounting. Reconcile SQLite usage before
// migration rather than carrying hidden quota drift into the new provider.
const usageByProject = new Map(quotaRows.project_file_usage.map(row=>[
  `${row.owner_id}\u0000${row.project_id}`,row
]));
const computedFiles = new Map();
for (const file of metadataRows) {
  const key = `${file.owner_id}\u0000${file.project_id}`;
  const current = computedFiles.get(key) || {bytes:0,files:0};
  current.bytes += Number(file.size);
  current.files += 1;
  computedFiles.set(key,current);
}
for (const [key,computed] of computedFiles) {
  const usage=usageByProject.get(key);
  if (!usage || Number(usage.used_bytes)!==computed.bytes ||
      Number(usage.used_files)!==computed.files)
    throw new Error("SQLite file metadata and used quota totals disagree; reconcile before migration.");
}
for (const [key,usage] of usageByProject) {
  const computed=computedFiles.get(key) || {bytes:0,files:0};
  if (Number(usage.used_bytes)!==computed.bytes || Number(usage.used_files)!==computed.files)
    throw new Error("SQLite used quota totals do not match stored file metadata; reconcile before migration.");
}
const reservedByProject = new Map();
for (const reservation of quotaRows.file_upload_reservations) {
  const key = `${reservation.owner_id}\u0000${reservation.project_id}`;
  const current=reservedByProject.get(key)||{bytes:0,files:0};
  current.bytes+=Number(reservation.size);current.files+=1;
  reservedByProject.set(key,current);
}
for (const [key,usage] of usageByProject) {
  const reserved=reservedByProject.get(key)||{bytes:0,files:0};
  if(Number(usage.reserved_bytes)!==reserved.bytes||Number(usage.reserved_files)!==reserved.files)
    throw new Error("SQLite reservation rows and reserved quota totals disagree; reconcile before migration.");
}
for (const key of reservedByProject.keys()) {
  if(!usageByProject.has(key))
    throw new Error("SQLite reservation rows reference a project with no usage row; reconcile before migration.");
}
const poolClient = await pool.connect();
let began = false;
let failure;
try {
  const metadataStore = new PostgresFileMetadataStore({pool,schemaName});
  const quotaStore = new PostgresFileStorageQuota({pool,schemaName});
  await metadataStore.ensureSchema();
  await quotaStore.ensureSchema();

  const summary = {
    mode: apply ? "apply" : "dry-run",
    source: {metadataDatabase:metadataPath,quotaDatabase:quotaPath,fileContentStorage:fileContentStoragePath},
    verifiedFileObjects: {count:fileContentVerification.count,totalBytes:fileContentVerification.totalBytes,manifestSha256:fileContentVerification.manifestSha256},
    targetSchema:schemaName,
    rows: {
      stored_files:metadataRows.length,
      ...Object.fromEntries(quotaTables.map(name=>[name,quotaRows[name].length]))
    },
    sourcePreserved:true
  };
  if (!apply) {
    console.log(JSON.stringify(summary,null,2));
  } else {
    await poolClient.query("BEGIN"); began=true;
    const owners = [...new Set([
      ...metadataRows.map(x=>x.owner_id),
      ...quotaTables.flatMap(name=>quotaRows[name].map(x=>x.owner_id))
    ])].sort();
    for (const owner of owners)
      await poolClient.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[owner]);

    for (const row of metadataRows) {
      await poolClient.query(`INSERT INTO ${q("stored_files")}
        (id,owner_id,project_id,original_name,stored_name,content_type,size,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
      [row.id,row.owner_id,row.project_id,row.original_name,row.stored_name,row.content_type,row.size,row.created_at]);
      const target=(await poolClient.query(`SELECT * FROM ${q("stored_files")} WHERE id=$1`,[row.id])).rows[0];
      if (!target || target.owner_id!==row.owner_id || target.project_id!==row.project_id ||
        target.original_name!==row.original_name || target.stored_name!==row.stored_name ||
        target.content_type!==row.content_type || !sameNumber(target.size,row.size) ||
        !sameTime(target.created_at,row.created_at))
        throw new Error(`Stored file metadata conflict for ID ${row.id}.`);
    }

    for (const row of quotaRows.project_file_quotas) {
      await poolClient.query(`INSERT INTO ${q("project_file_quotas")}
        (owner_id,project_id,max_bytes,max_files,updated_at) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(owner_id,project_id) DO NOTHING`,
      [row.owner_id,row.project_id,row.max_bytes,row.max_files,row.updated_at]);
      const t=(await poolClient.query(`SELECT * FROM ${q("project_file_quotas")} WHERE owner_id=$1 AND project_id=$2`,[row.owner_id,row.project_id])).rows[0];
      if(!t||!sameNumber(t.max_bytes,row.max_bytes)||!sameNumber(t.max_files,row.max_files)||!sameTime(t.updated_at,row.updated_at))
        throw new Error(`Project quota conflict for ${row.owner_id}/${row.project_id}.`);
    }
    for (const row of quotaRows.project_file_usage) {
      await poolClient.query(`INSERT INTO ${q("project_file_usage")}
        (owner_id,project_id,used_bytes,used_files,reserved_bytes,reserved_files,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(owner_id,project_id) DO NOTHING`,
      [row.owner_id,row.project_id,row.used_bytes,row.used_files,row.reserved_bytes,row.reserved_files,row.updated_at]);
      const t=(await poolClient.query(`SELECT * FROM ${q("project_file_usage")} WHERE owner_id=$1 AND project_id=$2`,[row.owner_id,row.project_id])).rows[0];
      if(!t||!["used_bytes","used_files","reserved_bytes","reserved_files"].every(k=>sameNumber(t[k],row[k]))||!sameTime(t.updated_at,row.updated_at))
        throw new Error(`Project usage conflict for ${row.owner_id}/${row.project_id}.`);
    }
    for (const row of quotaRows.owner_file_quotas) {
      await poolClient.query(`INSERT INTO ${q("owner_file_quotas")}
        (owner_id,max_bytes,max_files,updated_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(owner_id) DO NOTHING`,
      [row.owner_id,row.max_bytes,row.max_files,row.updated_at]);
      const t=(await poolClient.query(`SELECT * FROM ${q("owner_file_quotas")} WHERE owner_id=$1`,[row.owner_id])).rows[0];
      if(!t||!sameNumber(t.max_bytes,row.max_bytes)||!sameNumber(t.max_files,row.max_files)||!sameTime(t.updated_at,row.updated_at))
        throw new Error(`Owner quota conflict for ${row.owner_id}.`);
    }
    for (const row of quotaRows.file_upload_reservations) {
      await poolClient.query(`INSERT INTO ${q("file_upload_reservations")}
        (id,owner_id,project_id,size,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(id) DO NOTHING`,
      [row.id,row.owner_id,row.project_id,row.size,row.created_at,row.expires_at]);
      const t=(await poolClient.query(`SELECT * FROM ${q("file_upload_reservations")} WHERE id=$1`,[row.id])).rows[0];
      if(!t||t.owner_id!==row.owner_id||t.project_id!==row.project_id||!sameNumber(t.size,row.size)||
        !sameTime(t.created_at,row.created_at)||!sameTime(t.expires_at,row.expires_at))
        throw new Error(`Upload reservation conflict for ID ${row.id}.`);
    }

    await poolClient.query("COMMIT"); began=false;
    summary.verified=true;
    summary.applied=true;
    console.log(JSON.stringify(summary,null,2));
  }
} catch (error) {
  failure=error;
  if (began) {
    try { await poolClient.query("ROLLBACK"); }
    catch (rollbackError) { failure=new AggregateError([error,rollbackError],"Migration and rollback both failed."); }
  }
} finally {
  poolClient.release();
  metadataDb.close();
  quotaDb.close();
  await pool.end();
}
if (failure) throw failure;
