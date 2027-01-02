import test from "node:test";
import assert from "node:assert/strict";
import { createAiPlatformToolRuntime } from "./ai-platform-tool-runtime.js";

test("registers only the trusted read-only project description capability",async()=>{
 const audit=[];
 const runtime=createAiPlatformToolRuntime({
  projectAuthorization:{async requireAccess({securityContext,projectId,permission}){
   assert.equal(securityContext.trusted,true);assert.equal(projectId,"project-1");assert.equal(permission,"project:read");
   return {authorized:true,userId:"user-1"};
  }},
  projectStore:{async getProject(id){return {id,name:"BALA AI",owner_user_id:"private-owner",created_at:10,updated_at:20}}},
  auditStore:{record(event){audit.push(event);return true}}
 });
 const tools=runtime.registry.describe();
 assert.equal(tools.length,1);
 assert.equal(tools[0].name,"project.describe");
 assert.equal(tools[0].risk,"read");
 const result=await runtime.registry.execute({name:"project.describe",input:{},securityContext:{trusted:true},projectId:"project-1"});
 assert.deepEqual(result,{name:"project.describe",result:{id:"project-1",name:"BALA AI",createdAt:10,updatedAt:20}});
 assert.equal(JSON.stringify(result).includes("private-owner"),false);
 assert.deepEqual(audit.map(item=>item.event),["started","completed"]);
});

test("denies project tool execution when trusted project authorization fails",async()=>{
 const runtime=createAiPlatformToolRuntime({
  projectAuthorization:{async requireAccess(){throw new Error("denied")}},
  projectStore:{async getProject(){throw new Error("must not read")}},
  auditStore:{record(){return true}}
 });
 await assert.rejects(()=>runtime.registry.execute({name:"project.describe",input:{},securityContext:{},projectId:"project-1"}),error=>error.code==="AI_TOOL_ACCESS_DENIED");
});
