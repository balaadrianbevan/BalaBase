import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { TigrisRemoteRetentionManager } from "./tigris-remote-retention-manager.js";
import { TigrisRemoteRestoreService } from "./tigris-remote-restore-service.js";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
test("retention protects complete file-snapshot groups and requires confirmation", async () => {
  const deleted = [], objects = [
    {key:"file-snapshots/older/a.bin",lastModified:"2026-10-01T00:00:00Z",sizeBytes:1},
    {key:"file-snapshots/older/snapshot-manifest.json",lastModified:"2026-10-01T00:00:00Z",sizeBytes:1},
    {key:"file-snapshots/newer/a.bin",lastModified:"2026-12-26T00:00:00Z",sizeBytes:1},
    {key:"file-snapshots/newer/snapshot-manifest.json",lastModified:"2026-12-26T00:00:00Z",sizeBytes:1}
  ];
  const storage = { listAllObjects: async () => objects, deleteObject: async ({key}) => deleted.push(key) };
  const manager = new TigrisRemoteRetentionManager({objectStorage:storage,clock:()=>new Date("2026-12-27T00:00:00Z")});
  const plan = await manager.plan({prefix:"file-snapshots/",keepLast:1,maxAgeDays:30});
  assert.equal(plan.candidates.length,2); assert.ok(plan.candidates.every(item=>item.groupId==="older"));
  assert.equal((await manager.apply(plan)).dryRun,true);
  assert.equal((await manager.apply(plan,{confirm:true})).deleted.length,2);
});
test("retention rechecks remote state before deleting a newly protected group", async () => {
  let calls=0; const deleted=[];
  const storage={listAllObjects:async()=>calls++===0?[{key:"database/core/old.sqlite",lastModified:"2026-10-01T00:00:00Z",sizeBytes:1}]:[{key:"database/core/old.sqlite",lastModified:"2026-12-26T00:00:00Z",sizeBytes:1}],deleteObject:async({key})=>deleted.push(key)};
  const manager=new TigrisRemoteRetentionManager({objectStorage:storage,clock:()=>new Date("2026-12-27T00:00:00Z")});
  const plan=await manager.plan({prefix:"database/core/",keepLast:1,maxAgeDays:30});
  const result=await manager.apply(plan,{confirm:true}); assert.equal(result.deleted.length,0); assert.equal(deleted.length,0);
});
test("remote database restore verifies hash and SQLite integrity before isolated publication", async () => {
  const root=mkdtempSync(join(tmpdir(),"balabase-tigris-restore-")),source=join(root,"source.sqlite"),destination=join(root,"isolated","restored.sqlite"); mkdirSync(join(root,"isolated"));
  const db=new DatabaseSync(source);
  db.exec("CREATE TABLE database_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE database_records (id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, data_json TEXT NOT NULL); INSERT INTO database_collections VALUES ('c1','sample'); INSERT INTO database_records VALUES ('r1','c1','synthetic');"); db.close();
  const bytes=readFileSync(source),storage={getObject:async()=>({body:bytes,sha256:hash(bytes)})};
  try { const service=new TigrisRemoteRestoreService({objectStorage:storage}); const result=await service.restoreDatabase({key:"database/core/backup.sqlite",expectedSha256:hash(bytes),destinationPath:destination,requiredTables:["database_collections","database_records"]}); assert.equal(result.success,true); assert.equal(result.isolated,true); assert.equal(hash(readFileSync(destination)),hash(bytes)); }
  finally { rmSync(root,{recursive:true,force:true}); }
});
test("remote file snapshot restore verifies paired database identity and every file hash", async () => {
  const root=mkdtempSync(join(tmpdir(),"balabase-tigris-files-")),destination=join(root,"isolated-files"),id="12345678-1234-1234-1234-123456789abc",name="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.bin",file=Buffer.from("synthetic uploaded file"),databaseKey="database/file-metadata/backup.sqlite",databaseSha="b".repeat(64);
  const manifest={version:1,snapshotId:id,databaseBackupSha256:databaseSha,remoteDatabaseBackupKey:databaseKey,fileCount:1,totalBytes:file.length,files:[{storedName:name,sizeBytes:file.length,sha256:hash(file)}],uploadedFiles:[{key:"file-snapshots/"+id+"/"+name,sizeBytes:file.length,sha256:hash(file)}]};
  const objects=new Map([["file-snapshots/"+id+"/snapshot-manifest.json",Buffer.from(JSON.stringify(manifest))],["file-snapshots/"+id+"/"+name,file]]);
  const storage={getObject:async({key})=>{const body=objects.get(key);if(!body)throw new Error("missing");return{body,sha256:hash(body)};}};
  try { const service=new TigrisRemoteRestoreService({objectStorage:storage}); const result=await service.restoreFileSnapshot({snapshotId:id,databaseBackupKey:databaseKey,databaseBackupSha256:databaseSha,destinationPath:destination}); assert.equal(result.verified,true); assert.equal(readFileSync(join(destination,name)).toString(),"synthetic uploaded file"); await assert.rejects(service.restoreFileSnapshot({snapshotId:id,databaseBackupKey:databaseKey,databaseBackupSha256:databaseSha,expectedManifestSha256:"d".repeat(64),destinationPath:join(root,"wrong-manifest-hash")}),/trusted backup-set SHA-256/); await assert.rejects(service.restoreFileSnapshot({snapshotId:id,databaseBackupKey:databaseKey,databaseBackupSha256:"c".repeat(64),destinationPath:join(root,"bad")}),/paired database/); await assert.rejects(service.restoreFileSnapshot({snapshotId:id,databaseBackupKey:databaseKey,databaseBackupSha256:databaseSha,destinationPath:join(root,"oversize"),maxTotalBytes:1}),/size is invalid/); }
  finally { rmSync(root,{recursive:true,force:true}); }
});
test("retention rejects prefixes outside supported backup namespaces", async () => {
  const manager=new TigrisRemoteRetentionManager({objectStorage:{listAllObjects:async()=>[],deleteObject:async()=>{}}});
  await assert.rejects(manager.plan({prefix:"users/"}),/prefix/);
});

test("retention skips a planned object when its size changes", async () => {
  let listings=0; const deleted=[];
  const old={key:"database/core/old.sqlite",lastModified:"2026-10-01T00:00:00Z",sizeBytes:10};
  const newer={key:"database/core/new.sqlite",lastModified:"2026-12-26T00:00:00Z",sizeBytes:20};
  const changed={...old,sizeBytes:11};
  const storage={listAllObjects:async()=>listings++===0?[old,newer]:[changed,newer],deleteObject:async({key})=>deleted.push(key)};
  const manager=new TigrisRemoteRetentionManager({objectStorage:storage,clock:()=>new Date("2026-12-27T00:00:00Z")});
  const plan=await manager.plan({prefix:"database/core/",keepLast:1,maxAgeDays:30});
  const result=await manager.apply(plan,{confirm:true});
  assert.deepEqual(result.deleted,[]); assert.deepEqual(result.skippedGroups,["database/core/old.sqlite"]); assert.deepEqual(deleted,[]);
});

test("retention rejects duplicate deletion candidates", async () => {
  const storage={listAllObjects:async()=>[{key:"database/core/old.sqlite",lastModified:"2026-10-01T00:00:00Z",sizeBytes:1}],deleteObject:async()=>{}};
  const manager=new TigrisRemoteRetentionManager({objectStorage:storage,clock:()=>new Date("2026-12-27T00:00:00Z")});
  const plan=await manager.plan({prefix:"database/core/",keepLast:1,maxAgeDays:30}); plan.candidates.push({...plan.candidates[0]});
  await assert.rejects(manager.apply(plan,{confirm:true}),/invalid or duplicate/);
});