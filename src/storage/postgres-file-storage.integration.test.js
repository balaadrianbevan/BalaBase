/*
 * PostgreSQL file metadata and quota integration tests.
 * Enabled only against the disposable CI database.
 * FOR THE GLORY OF YAHUAH
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { Pool } from "pg";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BalaBaseFileStorage } from "./file-storage.js";
import { createQuotaEnforcedFileStorage } from "./file-storage-quota-integration.js";
import { PostgresFileStorageBackupService } from "./postgres-file-storage-backup.js";
import { ensurePostgresCommitLedger } from "./postgres-commit-ledger.js";
import {
  PostgresFileMetadataStore,
  PostgresFileStorageQuota
} from "./postgres-file-storage.js";

const connectionString=process.env.BALABASE_TEST_POSTGRES_URL;
const requireDigest=bytes=>createHash("sha256").update(bytes).digest("hex");
const enabled=process.env.CI==="true" &&
  process.env.BALABASE_RUN_POSTGRES_INTEGRATION==="true" &&
  typeof connectionString==="string" && connectionString.length>0;

test("PostgreSQL file metadata and quota stores enforce isolation, atomic reservations, expiry and reconciliation",
  {skip:enabled?false:"Disposable CI PostgreSQL service is not enabled."},
  async t=>{
    const parsed=new URL(connectionString);
    if(decodeURIComponent(parsed.pathname)!=="/balabase_test" ||
      !["postgres","localhost","127.0.0.1"].includes(parsed.hostname))
      throw new Error("Only the disposable local CI PostgreSQL database is permitted.");
    const pool=new Pool({connectionString,max:5,connectionTimeoutMillis:5000});
    const schemaName=`balabase_files_${randomUUID().replaceAll("-","")}`;
    const metadata=new PostgresFileMetadataStore({pool,schemaName});
    const quota=new PostgresFileStorageQuota({
      pool,schemaName,defaultMaxBytes:100,defaultMaxFiles:2,
      defaultOwnerMaxBytes:150,defaultOwnerMaxFiles:3,reservationTTLms:60000
    });
    t.after(async()=>{
      await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await pool.end();
    });

    const health=await metadata.checkConnection();
    assert.equal(health.connected,true);
    assert.equal(await quota.checkConnection(),true);
    await ensurePostgresCommitLedger({pool,schemaName});
    const readWatermark=async()=>Number((await pool.query(`SELECT committed_sequence FROM "${schemaName}"."balabase_recovery_watermark" WHERE singleton_id=1`)).rows[0].committed_sequence);

    const file={
      id:randomUUID(),ownerId:"owner-a",projectId:"project-a",
      originalName:"hello.txt",storedName:`${randomUUID()}.bin`,
      contentType:"text/plain",size:20,createdAt:new Date().toISOString()
    };
    const inserted=await metadata.insertFile(file);
    assert.equal(inserted.id,file.id);
    assert.equal(await readWatermark(),1,"file metadata writes and the recovery watermark must commit atomically");
    assert.equal((await metadata.getFile("owner-a","project-a",file.id)).name,"hello.txt");
    assert.equal(await metadata.getFile("owner-b","project-a",file.id),null);
    assert.equal((await metadata.getFileWithStoredName("owner-a","project-a",file.id)).storedName,file.storedName);
    assert.equal((await metadata.listFiles("owner-a","project-a")).length,1);
    assert.deepEqual(await metadata.deleteFile("owner-b","project-a",file.id),{success:false});
    assert.equal((await metadata.deleteFile("owner-a","project-a",file.id)).success,true);

    const localDirectory=await mkdtemp(join(tmpdir(),"balabase-pg-files-"));
    try {
      const rawFiles=new BalaBaseFileStorage({
        storagePath:join(localDirectory,"objects"),
        metadataStore:metadata
      });
      const protectedFiles=createQuotaEnforcedFileStorage({fileStorage:rawFiles,quota});
      const uploaded=await protectedFiles.upload({
        ownerId:"file-owner",projectId:"file-project",filename:"pg-backed.txt",
        contentType:"text/plain",data:Buffer.from("PostgreSQL metadata")
      });
      assert.equal(uploaded.name,"pg-backed.txt");
      assert.equal((await protectedFiles.listFiles("file-owner","file-project")).length,1);
      const downloaded=await protectedFiles.download("file-owner","file-project",uploaded.id);
      assert.equal(downloaded.data.toString(),"PostgreSQL metadata");
      assert.equal((await quota.getUsage("file-owner","file-project")).usedBytes,19);
      assert.equal((await protectedFiles.deleteFile("file-owner","file-project",uploaded.id)).success,true);
      assert.equal(await protectedFiles.getFile("file-owner","file-project",uploaded.id),null);
      assert.equal((await quota.getUsage("file-owner","file-project")).usedBytes,0);
    } finally {
      await rm(localDirectory,{recursive:true,force:true});
    }

    const attempts=await Promise.allSettled([
      quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:40}),
      quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:40}),
      quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:40})
    ]);
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,2);
    assert.equal(attempts.filter(x=>x.status==="rejected").length,1);
    const usage=await quota.getUsage("owner-a","project-a");
    assert.equal(usage.reservedBytes,80);
    assert.equal(usage.reservedFiles,2);

    const reservations=attempts.filter(x=>x.status==="fulfilled").map(x=>x.value);
    const committed=await quota.commitUpload(reservations[0].reservationId);
    assert.equal(committed.success,true);
    assert.equal((await quota.getUsage("owner-a","project-a")).usedBytes,40);
    assert.equal((await quota.cancelUpload(reservations[1].reservationId)).success,true);
    assert.equal((await quota.getUsage("owner-a","project-a")).reservedBytes,0);

    const expiryQuota=new PostgresFileStorageQuota({
      pool,schemaName,defaultMaxBytes:100,defaultMaxFiles:2,
      defaultOwnerMaxBytes:150,defaultOwnerMaxFiles:3,reservationTTLms:100
    });
    const expiring=await expiryQuota.reserveUpload({ownerId:"owner-a",projectId:"project-b",size:10});
    await new Promise(resolve=>setTimeout(resolve,150));
    const cleaned=await expiryQuota.cleanupExpiredReservations();
    assert.ok(cleaned.cleanedReservations>=1);
    await assert.rejects(()=>expiryQuota.commitUpload(expiring.reservationId),
      error=>error.code==="RESERVATION_NOT_FOUND");

    await quota.reconcileProjectUsage({ownerId:"owner-a",projectId:"project-a",usedBytes:30,usedFiles:1});
    assert.equal((await quota.getUsage("owner-a","project-a")).usedBytes,30);
    await assert.rejects(()=>quota.setQuota({ownerId:"owner-a",projectId:"project-a",maxBytes:10,maxFiles:1}),
      error=>error.code==="QUOTA_BELOW_USAGE");
    await quota.setOwnerQuota({ownerId:"owner-a",maxBytes:200,maxFiles:5});
    assert.equal((await quota.getOwnerQuota("owner-a")).maxBytes,200);

    await pool.query(`INSERT INTO "${schemaName}"."project_file_usage"
      (owner_id,project_id,used_bytes,reserved_bytes,used_files,reserved_files,updated_at)
      VALUES($1,$2,$3,$4,0,0,NOW())`,
      ["overflow-owner","overflow-project",String(Number.MAX_SAFE_INTEGER),"1"]);
    await assert.rejects(()=>quota.getOwnerUsage("overflow-owner"), error=>error.code==="USAGE_COUNTER_OVERFLOW");
    await assert.rejects(()=>quota.reserveUpload({ownerId:"overflow-owner",projectId:"new-project",size:1}), error=>error.code==="USAGE_COUNTER_OVERFLOW");

    await metadata.insertFile({
      id:randomUUID(),ownerId:"snapshot-owner",projectId:"snapshot-project",
      originalName:"snapshot.txt",storedName:`${randomUUID()}.bin`,
      contentType:"text/plain",size:12,createdAt:new Date().toISOString()
    });
    await quota.setQuota({
      ownerId:"snapshot-owner",projectId:"snapshot-project",
      maxBytes:1000,maxFiles:10
    });
    const snapshotTransactionStatements=[];
    let concurrentQuotaMutationApplied=false;
    const backupPool={
      query:(...args)=>pool.query(...args),
      end:(...args)=>pool.end(...args),
      connect:async()=>{
        const client=await pool.connect();
        return {
          query:async(...args)=>{
            snapshotTransactionStatements.push(args[0]);
            const result=await client.query(...args);
            // Commit a concurrent update after the snapshot's first SELECT.
            // REPEATABLE READ must keep later quota reads at the same point
            // in time as the earlier file-metadata read.
            if(!concurrentQuotaMutationApplied &&
              typeof args[0]==="string" && args[0].trimStart().startsWith("SELECT")) {
              concurrentQuotaMutationApplied=true;
              await pool.query('UPDATE "'+schemaName+'"."project_file_quotas" SET max_bytes=777 WHERE owner_id=$1 AND project_id=$2',
                ["snapshot-owner","snapshot-project"]);
            }
            return result;
          },
          release:error=>client.release(error)
        };
      }
    };
    const backupService=new PostgresFileStorageBackupService({
      pool:backupPool,schemaName,encryptionKey:randomBytes(32).toString("base64"),
      objectStorage:{
        async putObject({key,body}) { this.key=key;this.bytes=Buffer.from(body);return {etag:"test-etag"}; },
        async getObject({key}) { assert.equal(key,this.key);return {body:this.bytes,sha256:requireDigest(this.bytes)}; }
      }
    });
    const snapshot=await backupService.createSnapshot();
    assert.equal(snapshot.success,true);
    assert.equal(snapshot.snapshot.tables.length,12);
    assert.equal(snapshotTransactionStatements[0],
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    assert.equal(snapshotTransactionStatements.at(-1),"COMMIT");
    assert.equal(snapshotTransactionStatements.filter(sql=>sql==="COMMIT").length,1);
    assert.equal(concurrentQuotaMutationApplied,true);
    const snapshotQuota=snapshot.snapshot.tables
      .find(table=>table.name==="project_file_quotas").rows
      .find(row=>row.owner_id==="snapshot-owner" && row.project_id==="snapshot-project");
    assert.equal(Number(snapshotQuota.max_bytes),1000,
      "snapshot must retain the quota value from its original MVCC snapshot");
    const liveQuota=await pool.query('SELECT max_bytes FROM "'+schemaName+'"."project_file_quotas" WHERE owner_id=$1 AND project_id=$2',
      ["snapshot-owner","snapshot-project"]);
    assert.equal(Number(liveQuota.rows[0].max_bytes),777,
      "concurrent quota update must commit outside the backup snapshot");
    const uploadedSnapshot=await backupService.uploadSnapshot({snapshot});
    assert.equal(uploadedSnapshot.verified,true);
    const targetSchema=`balabase_restore_${randomUUID().replaceAll("-","")}`;
    try {
      const restored=await backupService.restoreSnapshot({
        snapshot:snapshot.snapshot,expectedSha256:snapshot.sha256,targetSchemaName:targetSchema
      });
      assert.equal(restored.success,true);
      assert.equal(restored.restoredTables.stored_files,1);
      const restoredFile=(await pool.query(
        `SELECT original_name FROM "${targetSchema}"."stored_files" WHERE owner_id=$1`,
        ["snapshot-owner"]
      )).rows[0];
      assert.equal(restoredFile.original_name,"snapshot.txt");
      const incompleteSnapshot=structuredClone(snapshot.snapshot);
      const incompleteStoredFiles=incompleteSnapshot.tables.find(table=>table.name==="stored_files");
      delete incompleteStoredFiles.rows[0].created_at;
      const incompleteDigest=requireDigest(Buffer.from(JSON.stringify(incompleteSnapshot)));
      const incompleteTargetSchema=`balabase_incomplete_restore_${randomUUID().replaceAll("-","")}`;
      await assert.rejects(()=>backupService.restoreSnapshot({
        snapshot:incompleteSnapshot,expectedSha256:incompleteDigest,
        targetSchemaName:incompleteTargetSchema
      }),/table is invalid/);
      const incompleteSchema=(await pool.query(
        "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=$1) AS present",
        [incompleteTargetSchema]
      )).rows[0].present;
      assert.equal(incompleteSchema,false,
        "incomplete snapshot rows must be rejected before creating a restore schema");

      const brokenSnapshot=structuredClone(snapshot.snapshot);
      const storedFilesTable=brokenSnapshot.tables.find(table=>table.name==="stored_files");
      storedFilesTable.rows.push(structuredClone(storedFilesTable.rows[0]));
      const brokenDigest=requireDigest(Buffer.from(JSON.stringify(brokenSnapshot)));
      const failedTargetSchema=`balabase_failed_restore_${randomUUID().replaceAll("-","")}`;
      await assert.rejects(()=>backupService.restoreSnapshot({
        snapshot:brokenSnapshot,expectedSha256:brokenDigest,
        targetSchemaName:failedTargetSchema
      }));
      const failedSchema=(await pool.query(
        "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=$1) AS present",
        [failedTargetSchema]
      )).rows[0].present;
      assert.equal(failedSchema,false,
        "failed restore must remove only the isolated schema created by that attempt");

      const existingTargetSchema=`balabase_existing_restore_${randomUUID().replaceAll("-","")}`;
      await pool.query(`CREATE SCHEMA "${existingTargetSchema}"`);
      await pool.query(`CREATE TABLE "${existingTargetSchema}".sentinel (id INTEGER PRIMARY KEY)`);
      await pool.query(`INSERT INTO "${existingTargetSchema}".sentinel(id) VALUES(7)`);
      await assert.rejects(()=>backupService.restoreSnapshot({
        snapshot:snapshot.snapshot,expectedSha256:snapshot.sha256,
        targetSchemaName:existingTargetSchema
      }));
      const sentinel=(await pool.query(
        `SELECT id FROM "${existingTargetSchema}".sentinel`
      )).rows[0];
      assert.equal(sentinel.id,7,
        "restore must preserve a pre-existing schema it did not create");
      await pool.query(`DROP SCHEMA "${existingTargetSchema}" CASCADE`);

      await assert.rejects(()=>backupService.restoreSnapshot({
        snapshot:snapshot.snapshot,expectedSha256:"0".repeat(64),
        targetSchemaName:`balabase_bad_${randomUUID().replaceAll("-","")}`
      }),/SHA-256 mismatch/);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${targetSchema}" CASCADE`);
    }
  });


test("PostgreSQL file metadata rejects invalid values before touching the database", async () => {
  let queryCount = 0;
  const pool = {
    async query() { queryCount += 1; return { rows: [] }; },
    async connect() { throw new Error("A connection is not expected for invalid metadata."); }
  };
  const metadata = new PostgresFileMetadataStore({ pool });
  const valid = {
    id: randomUUID(),
    ownerId: "owner-a",
    projectId: "project-a",
    originalName: "safe.txt",
    storedName: "safe-object.bin",
    contentType: "text/plain",
    size: 12,
    createdAt: new Date().toISOString()
  };
  const invalidCases = [
    { file: null, code: "INVALID_FILE_METADATA" },
    { file: { ...valid, id: " " }, code: "INVALID_IDENTIFIER" },
    { file: { ...valid, originalName: "" }, code: "INVALID_FILE_METADATA" },
    { file: { ...valid, originalName: "x".repeat(1025) }, code: "INVALID_FILE_METADATA" },
    { file: { ...valid, storedName: "bad" + String.fromCharCode(0) + "name" }, code: "INVALID_FILE_METADATA" },
    { file: { ...valid, contentType: " " }, code: "INVALID_FILE_METADATA" },
    { file: { ...valid, size: 0 }, code: "INVALID_FILE_SIZE" },
    { file: { ...valid, size: Number.MAX_SAFE_INTEGER + 1 }, code: "INVALID_FILE_SIZE" },
    { file: { ...valid, createdAt: "not-a-timestamp" }, code: "INVALID_FILE_TIMESTAMP" }
  ];

  for (const { file, code } of invalidCases) {
    await assert.rejects(
      () => metadata.insertFile(file),
      error => error.code === code
    );
  }
  assert.equal(queryCount, 0, "invalid metadata must be rejected before schema or row queries");
});


test("PostgreSQL file snapshot restore rejects invalid envelope fields before database access", async () => {
  let queryCount = 0;
  const pool = {
    async query() { queryCount += 1; return { rows: [] }; },
    async connect() { throw new Error("A connection is not expected for invalid snapshots."); }
  };
  const backup = new PostgresFileStorageBackupService({ pool, schemaName: "balabase" });
  const validEnvelope = {
    version: 1,
    snapshotId: randomUUID(),
    sourceSchema: "balabase",
    createdAt: new Date().toISOString(),
    tables: []
  };
  const invalidSnapshots = [
    { ...validEnvelope, snapshotId: "not-a-snapshot-id" },
    { ...validEnvelope, sourceSchema: "Bad-Schema" },
    { ...validEnvelope, createdAt: "not-a-date" }
  ];

  for (const snapshot of invalidSnapshots) {
    const expectedSha256 = requireDigest(Buffer.from(JSON.stringify(snapshot)));
    await assert.rejects(
      () => backup.restoreSnapshot({
        snapshot,
        expectedSha256,
        targetSchemaName: `balabase_invalid_envelope_${randomUUID().replaceAll("-", "")}`
      }),
      /snapshot (?:is invalid|document metadata is invalid)/
    );
  }

  assert.equal(queryCount, 0, "invalid snapshot envelopes must be rejected before any database access");
});
