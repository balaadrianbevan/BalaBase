import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {verifyLocalFileObjects} from "./file-storage-source-verifier.js";
const FILE_NAME="123e4567-e89b-12d3-a456-426614174000.bin";
const row=(overrides={})=>({id:"file-1",owner_id:"owner-1",project_id:"project-1",stored_name:FILE_NAME,size:5,...overrides});
test("verifies local file size and returns stable SHA-256 inventory",async t=>{
 const root=await mkdtemp(join(tmpdir(),"balabase-file-source-"));t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(root,FILE_NAME),"hello");
 const a=await verifyLocalFileObjects({metadataRows:[row()],storagePath:root});
 const b=await verifyLocalFileObjects({metadataRows:[row()],storagePath:root});
 assert.equal(a.count,1);assert.equal(a.totalBytes,5);assert.match(a.files[0].sha256,/^[a-f0-9]{64}$/);assert.equal(a.manifestSha256,b.manifestSha256);
});
test("rejects a missing local file object",async t=>{
 const root=await mkdtemp(join(tmpdir(),"balabase-file-source-"));t.after(()=>rm(root,{recursive:true,force:true}));
 await assert.rejects(verifyLocalFileObjects({metadataRows:[row()],storagePath:root}),/ENOENT/);
});
test("rejects a file whose byte size differs from metadata",async t=>{
 const root=await mkdtemp(join(tmpdir(),"balabase-file-source-"));t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(root,FILE_NAME),"hello!");
 await assert.rejects(verifyLocalFileObjects({metadataRows:[row()],storagePath:root}),/size does not match/);
});
test("rejects symbolic links",async t=>{
 const root=await mkdtemp(join(tmpdir(),"balabase-file-source-")),outside=await mkdtemp(join(tmpdir(),"balabase-file-outside-"));
 t.after(async()=>{await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true});});
 await writeFile(join(outside,FILE_NAME),"hello");await symlink(join(outside,FILE_NAME),join(root,FILE_NAME));
 await assert.rejects(verifyLocalFileObjects({metadataRows:[row()],storagePath:root}),/regular local file/);
});
test("rejects unsafe filenames and duplicate metadata IDs",async()=>{
 await assert.rejects(verifyLocalFileObjects({metadataRows:[row({stored_name:"../outside.bin"})],storagePath:tmpdir()}),/invalid ID or internal object filename/);
 await assert.rejects(verifyLocalFileObjects({metadataRows:[row(),row()],storagePath:tmpdir()}),/duplicate file IDs/);
});
test("empty metadata returns an empty inventory without requiring a directory",async()=>{
 const result=await verifyLocalFileObjects({metadataRows:[],storagePath:join(tmpdir(),"not-created")});
 assert.equal(result.count,0);assert.equal(result.totalBytes,0);assert.equal(result.files.length,0);
});
