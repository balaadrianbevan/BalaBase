/*
 * PostgreSQL file metadata and quota integration tests.
 * Enabled only against the disposable CI database.
 * FOR THE GLORY OF YAHUAH
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { Pool } from "pg";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BalaBaseFileStorage } from "./file-storage.js";
import { createQuotaEnforcedFileStorage } from "./file-storage-quota-integration.js";
import { PostgresFileStorageBackupService } from "./postgres-file-storage-backup.js";
import { PostgresFileOperationWorker } from "./postgres-file-operation-worker.js";
import {
  PostgresFileMetadataStore,
  PostgresFileStorageQuota
} from "./postgres-file-storage.js";
import {ensurePostgresCommitLedger} from "./postgres-commit-ledger.js";
import {TigrisFileContentStorage} from "./tigris-file-content-storage.js";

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
    const readWatermark=async()=>Number((await pool.query(
      `SELECT committed_sequence FROM "${schemaName}"."balabase_recovery_watermark" WHERE singleton_id=1`
    )).rows[0].committed_sequence);
    assert.equal(await readWatermark(),0);

    const file={
      id:randomUUID(),ownerId:"owner-a",projectId:"project-a",
      originalName:"hello.txt",storedName:`${randomUUID()}.bin`,
      contentType:"text/plain",size:20,createdAt:new Date().toISOString()
    };
    const inserted=await metadata.insertFile(file);
    assert.equal(inserted.id,file.id);
    assert.equal(await readWatermark(),1,"file metadata insert must advance the platform commit ledger");
    assert.equal((await metadata.getFile("owner-a","project-a",file.id)).name,"hello.txt");
    assert.equal(await metadata.getFile("owner-b","project-a",file.id),null);
    assert.equal((await metadata.getFileWithStoredName("owner-a","project-a",file.id)).storedName,file.storedName);
    assert.equal((await metadata.listFiles("owner-a","project-a")).length,1);
    assert.deepEqual(await metadata.deleteFile("owner-b","project-a",file.id),{success:false});
    const initialReservation=await quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:20});
    assert.equal((await quota.commitUpload(initialReservation.reservationId)).success,true);
    const queuedDelete=await metadata.deleteFile("owner-a","project-a",file.id);
    assert.equal(queuedDelete.success,true);
    assert.equal(queuedDelete.cleanupQueued,true);

    const localDirectory=await mkdtemp(join(tmpdir(),"balabase-pg-files-"));
    try {
      const remoteObjects = new Map();
      const contentStore = new TigrisFileContentStorage({
        objectStorage: {
          async putObject({key,body}) {
            remoteObjects.set(key,Buffer.from(body));
            return {success:true,key,sizeBytes:body.length,sha256:requireDigest(body)};
          },
          async getObject({key}) {
            const body=remoteObjects.get(key);
            if(!body) throw new Error("Remote test object is missing.");
            return {body:Buffer.from(body),sizeBytes:body.length,sha256:requireDigest(body)};
          },
          async deleteObject({key}) {
            const existed=remoteObjects.delete(key);
            return {success:existed,key};
          }
        }
      });
      const rawFiles=new BalaBaseFileStorage({
        storagePath:join(localDirectory,"objects"),
        metadataStore:metadata,
        contentStore
      });
      // The earlier metadata-only fixture must have a corresponding remote
      // object so the outbox worker exercises a real successful deletion.
      await contentStore.putObject({
        storedName: file.storedName,
        body: Buffer.from("postgres file cleanup fixture"),
        contentType: "text/plain"
      });
      const worker=new PostgresFileOperationWorker({
        pool,schemaName,deleteStoredObject:storedName=>rawFiles.deleteStoredObject(storedName),quota,
        pollIntervalMs:60000
      });
      try {
      const initialCleanup=await worker.processBatch();
      assert.equal(initialCleanup.completed,1);
      const duplicateRelease=await quota.releaseStorage({
        ownerId:"owner-a",projectId:"project-a",size:20,operationId:queuedDelete.operationId
      });
      assert.equal(duplicateRelease.alreadyReleased,true);
      assert.equal((await quota.getUsage("owner-a","project-a")).usedBytes,0);
      const protectedFiles=createQuotaEnforcedFileStorage({fileStorage:rawFiles,quota});
      const watermarkBeforeAtomicUpload = await readWatermark();
      const uploaded=await protectedFiles.upload({
        ownerId:"file-owner",projectId:"file-project",filename:"pg-backed.txt",
        contentType:"text/plain",data:Buffer.from("PostgreSQL metadata")
      });
      assert.equal(await readWatermark(),watermarkBeforeAtomicUpload+2,
        "one reservation event and one combined metadata-plus-quota commit event are required");
      assert.equal(uploaded.name,"pg-backed.txt");
      assert.equal(remoteObjects.size,1,
        "remote bytes must be written and read-after-write verified before metadata/quota commit");
      assert.equal((await protectedFiles.listFiles("file-owner","file-project")).length,1);
      const downloaded=await protectedFiles.download("file-owner","file-project",uploaded.id);
      assert.equal(downloaded.data.toString(),"PostgreSQL metadata");
      assert.equal((await quota.getUsage("file-owner","file-project")).usedBytes,19);
      const watermarkBeforeAtomicDelete = await readWatermark();
      const deletion=await protectedFiles.deleteFile("file-owner","file-project",uploaded.id);
      assert.equal(deletion.success,true);
      assert.equal(deletion.cleanupQueued,true);
      assert.equal(await readWatermark(),watermarkBeforeAtomicDelete+1,
        "file metadata deletion and quota release must share one committed-write ledger event");
      assert.equal((await quota.getUsage("file-owner","file-project")).usedBytes,0,
        "quota must be released in the same transaction as metadata deletion");
      assert.equal(await protectedFiles.getFile("file-owner","file-project",uploaded.id),null);
      const cleanup=await worker.processBatch();
      assert.equal(cleanup.completed,1);
      assert.equal(remoteObjects.size,0,"durable outbox cleanup must remove the remote object");
      assert.equal((await quota.getUsage("file-owner","file-project")).usedBytes,0);
      } finally { await worker.close(); }
    } finally {
      await rm(localDirectory,{recursive:true,force:true});
    }

    const watermarkBeforeReservations=await readWatermark();
    const attempts=await Promise.allSettled([
      quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:40}),
      quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:40}),
      quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:40})
    ]);
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,2);
    assert.equal(attempts.filter(x=>x.status==="rejected").length,1);
    assert.equal(await readWatermark(),watermarkBeforeReservations+2,
      "only successful quota reservations advance the ledger");
    const usage=await quota.getUsage("owner-a","project-a");
    assert.equal(usage.reservedBytes,80);
    assert.equal(usage.reservedFiles,2);

    const reservations=attempts.filter(x=>x.status==="fulfilled").map(x=>x.value);
    const watermarkBeforeCommit=await readWatermark();
    const committed=await quota.commitUpload(reservations[0].reservationId);
    assert.equal(committed.success,true);
    assert.equal(await readWatermark(),watermarkBeforeCommit+1,
      "quota commit must advance the ledger atomically");
    assert.equal((await quota.getUsage("owner-a","project-a")).usedBytes,40);
    const watermarkBeforeCancel=await readWatermark();
    assert.equal((await quota.cancelUpload(reservations[1].reservationId)).success,true);
    assert.equal(await readWatermark(),watermarkBeforeCancel+1,
      "quota cancellation must advance the ledger atomically");
    assert.equal((await quota.getUsage("owner-a","project-a")).reservedBytes,0);
    assert.equal((await quota.cancelUpload(reservations[1].reservationId)).alreadyResolved,true,
      "repeated cancellation resolves from the durable outcome ledger");
    assert.equal((await quota.commitUpload(reservations[0].reservationId)).alreadyCommitted,true,
      "retry after ambiguous commit resolves from the durable outcome ledger");
    await assert.rejects(()=>quota.cancelUpload(reservations[0].reservationId),
      error=>error.code==="RESERVATION_ALREADY_COMMITTED");
    const rollbackId=randomUUID();
    const rollback=await quota.rollbackUpload({reservationId:reservations[0].reservationId,operationId:rollbackId});
    assert.equal(rollback.outcome,"committed");
    const rollbackRetry=await quota.rollbackUpload({reservationId:reservations[0].reservationId,operationId:rollbackId});
    assert.equal(rollbackRetry.alreadyReleased,true);
    assert.equal((await quota.getUsage("owner-a","project-a")).usedBytes,0);
    const pending=await quota.reserveUpload({ownerId:"owner-a",projectId:"project-a",size:10});
    const pendingRollback=await quota.rollbackUpload({reservationId:pending.reservationId,operationId:randomUUID()});
    assert.equal(pendingRollback.outcome,"cancelled",
      "rollback of a still-reserved upload releases reserved quota without touching used quota");
    const afterPendingRollback=await quota.getUsage("owner-a","project-a");
    assert.equal(afterPendingRollback.reservedBytes,0);
    assert.equal(afterPendingRollback.usedBytes,0);

    const expiryQuota=new PostgresFileStorageQuota({
      pool,schemaName,defaultMaxBytes:100,defaultMaxFiles:2,
      defaultOwnerMaxBytes:150,defaultOwnerMaxFiles:3,reservationTTLms:100
    });
    const expiring=await expiryQuota.reserveUpload({ownerId:"owner-a",projectId:"project-b",size:10});
    await new Promise(resolve=>setTimeout(resolve,150));
    const cleaned=await expiryQuota.cleanupExpiredReservations();
    assert.ok(cleaned.cleanedReservations>=1);
    assert.equal((await pool.query(
      `SELECT outcome FROM "${schemaName}"."file_upload_reservation_outcomes" WHERE reservation_id=$1`,
      [expiring.reservationId]
    )).rows[0].outcome,"expired");
    await assert.rejects(()=>expiryQuota.commitUpload(expiring.reservationId),
      error=>error.code==="RESERVATION_NOT_FOUND");


    const mismatchReservation = await quota.reserveUpload({
      ownerId:"atomic-owner",projectId:"atomic-project",size:5
    });
    await assert.rejects(() => quota.commitUpload(
      mismatchReservation.reservationId,
      {fileMetadata:{
        id:randomUUID(),ownerId:"different-owner",projectId:"atomic-project",
        name:"mismatch.txt",storedName:`${randomUUID()}.bin`,
        contentType:"text/plain",size:5,createdAt:new Date().toISOString()
      }}
    ), error => error.code === "FILE_RESERVATION_MISMATCH");
    assert.equal((await pool.query(
      `SELECT COUNT(*)::int AS count FROM "${schemaName}"."stored_files" WHERE owner_id=$1`,
      ["different-owner"]
    )).rows[0].count,0,"mismatched metadata must never become visible");
    assert.equal((await quota.getUsage("atomic-owner","atomic-project")).reservedBytes,5,
      "failed metadata-plus-quota transaction must preserve its reservation");
    assert.equal((await quota.cancelUpload(mismatchReservation.reservationId)).success,true);

    await quota.reconcileProjectUsage({ownerId:"owner-a",projectId:"project-a",usedBytes:30,usedFiles:1});
    assert.equal((await quota.getUsage("owner-a","project-a")).usedBytes,30);
    await assert.rejects(()=>quota.setQuota({ownerId:"owner-a",projectId:"project-a",maxBytes:10,maxFiles:1}),
      error=>error.code==="QUOTA_BELOW_USAGE");
    await quota.setOwnerQuota({ownerId:"owner-a",maxBytes:200,maxFiles:5});
    assert.equal((await quota.getOwnerQuota("owner-a")).maxBytes,200);

    await metadata.insertFile({
      id:randomUUID(),ownerId:"snapshot-owner",projectId:"snapshot-project",
      originalName:"snapshot.txt",storedName:`${randomUUID()}.bin`,
      contentType:"text/plain",size:12,createdAt:new Date().toISOString()
    });
    const backupService=new PostgresFileStorageBackupService({
      pool,schemaName,
      objectStorage:{
        async putObject({key,body}) { this.key=key;this.bytes=Buffer.from(body);return {etag:"test-etag"}; },
        async getObject({key}) { assert.equal(key,this.key);return {body:this.bytes,sha256:requireDigest(this.bytes)}; }
      }
    });
    const snapshot=await backupService.createSnapshot();
    assert.equal(snapshot.consistency,"repeatable_read_read_only");
    assert.equal(snapshot.snapshot.consistency,"repeatable_read_read_only");
    assert.equal(snapshot.success,true);
    assert.equal(snapshot.snapshot.tables.length,11);
    assert.ok(snapshot.snapshot.tables.some(table=>table.name==="file_upload_reservation_outcomes"));
    const historyTable=snapshot.snapshot.tables.find(table=>table.name==="balabase_recovery_write_events");
    const watermarkTable=snapshot.snapshot.tables.find(table=>table.name==="balabase_recovery_watermark");
    const historyStateTable=snapshot.snapshot.tables.find(table=>table.name==="balabase_recovery_write_history_state");
    assert.ok(historyTable.rows.length>0,"backup must retain committed-write event history");
    assert.equal(Number(historyTable.rows.at(-1).committed_sequence),
      Number(watermarkTable.rows[0].committed_sequence));
    assert.equal(Number(historyStateTable.rows[0].history_version),1);
    const uploadedSnapshot=await backupService.uploadSnapshot({snapshot});
    assert.equal(uploadedSnapshot.verified,true);
    const targetSchema=`balabase_restore_${randomUUID().replaceAll("-","")}`;
    try {
      const restored=await backupService.restoreSnapshot({
        snapshot:snapshot.snapshot,expectedSha256:snapshot.sha256,targetSchemaName:targetSchema
      });
      assert.equal(restored.success,true);
      assert.equal(restored.restoredTables.stored_files,1);
      assert.equal(restored.restoredTables.balabase_recovery_write_events,historyTable.rows.length);
      const restoredWatermark=(await pool.query(
        `SELECT committed_sequence FROM "${targetSchema}"."balabase_recovery_watermark" WHERE singleton_id=1`
      )).rows[0];
      assert.equal(Number(restoredWatermark.committed_sequence),
        Number(watermarkTable.rows[0].committed_sequence));
      const restoredFile=(await pool.query(
        `SELECT original_name FROM "${targetSchema}"."stored_files" WHERE owner_id=$1`,
        ["snapshot-owner"]
      )).rows[0];
      assert.equal(restoredFile.original_name,"snapshot.txt");
      await assert.rejects(()=>backupService.restoreSnapshot({
        snapshot:snapshot.snapshot,expectedSha256:"0".repeat(64),
        targetSchemaName:`balabase_bad_${randomUUID().replaceAll("-","")}`
      }),/SHA-256 mismatch/);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${targetSchema}" CASCADE`);
    }
  });
