import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AiToolAuditStore } from "./ai-tool-audit-store.js";

test("persists minimal AI tool lifecycle audit events without request input fields",()=>{
 const dir=mkdtempSync(path.join(tmpdir(),"balabase-ai-tool-audit-"));
 const file=path.join(dir,"audit.sqlite");
 try{
  const store=new AiToolAuditStore(file);
  assert.equal(store.record({event:"started",tool:"project.describe",userId:"user-1",projectId:"project-1",risk:"read"}),true);
  assert.equal(store.record({event:"succeeded",tool:"project.describe",userId:"user-1",projectId:"project-1",risk:"read"}),true);
  const rows=store.listRecent("project-1");
  assert.equal(rows.length,2);
  assert.equal(rows[0].event,"succeeded");
  assert.equal(rows[0].tool,"project.describe");
  assert.equal(Object.hasOwn(rows[0],"input"),false);
  store.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test("rejects malformed audit events and unbounded queries",()=>{
 const dir=mkdtempSync(path.join(tmpdir(),"balabase-ai-tool-audit-"));
 try{
  const store=new AiToolAuditStore(path.join(dir,"audit.sqlite"));
  assert.throws(()=>store.record({event:"started",tool:"project.describe",userId:"user-1",projectId:"project-1",risk:"read",input:{secret:"x"}}));
  assert.throws(()=>store.listRecent("project-1",101));
  store.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});
