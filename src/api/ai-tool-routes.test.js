import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { BalaBaseSecurityContext } from "../security/security-context.js";
import { createAiPlatformToolRuntime } from "../ai/ai-platform-tool-runtime.js";
import { createAiToolRoutes } from "./ai-tool-routes.js";

function request(url,options={}){
 const {method="GET",body=null,origin="https://console.example",token="valid-session-token-12345678901234567890"}=options;
 const req=new EventEmitter();req.url=url;req.method=method;
 req.headers={origin,cookie:token?"balabase_session="+encodeURIComponent(token):""};
 req[Symbol.asyncIterator]=async function*(){if(body!==null)yield Buffer.from(JSON.stringify(body))};
 return req;
}
function response(){return {statusCode:null,headers:{},body:null,writeHead(status,headers){this.statusCode=status;this.headers=headers},end(value){this.body=value},destroy(){this.destroyed=true}}}
const authenticator=new BalaBaseSecurityContext({async validateSession(token){if(token!=="valid-session-token-12345678901234567890")throw new Error("invalid");return {userId:"user-1",expiresAt:Date.now()+60000}}});
function makeHandler(){
 const runtime=createAiPlatformToolRuntime({
  projectAuthorization:{async requireAccess({projectId,permission}){if(projectId!=="project-1"||!["ai:use","project:read"].includes(permission))throw Object.assign(new Error("denied"),{code:"PROJECT_ACCESS_DENIED"});return {authorized:true,userId:"user-1"}}},
  projectStore:{async getProject(id){return {id,name:"BALA AI",owner_user_id:"user-1",created_at:1,updated_at:2}}},
  auditStore:{record(){return true}}
 });
 return createAiToolRoutes({registry:runtime.registry,securityContextAuthenticator:authenticator,projectAuthorization:{async requireAccess(){return {authorized:true}}},allowedOrigins:["https://console.example"]});
}

test("discovers read-only AI tools only for an authenticated project session",async()=>{
 const handler=makeHandler(),res=response();
 await handler(request("/api/ai/tools?projectId=project-1"),res);
 assert.equal(res.statusCode,200);assert.equal(JSON.parse(res.body).tools[0].name,"project.describe");
});
test("executes a trusted read-only project tool through authenticated origin-checked route",async()=>{
 const handler=makeHandler(),res=response();
 await handler(request("/api/ai/tools/project.describe/execute",{method:"POST",body:{projectId:"project-1",input:{}}}),res);
 assert.equal(res.statusCode,200);assert.equal(JSON.parse(res.body).result.result.name,"BALA AI");
});
test("rejects cross-origin and unauthenticated tool execution",async()=>{
 const handler=makeHandler(),badOrigin=response();
 await handler(request("/api/ai/tools/project.describe/execute",{method:"POST",origin:"https://evil.example",body:{projectId:"project-1",input:{}}}),badOrigin);
 assert.equal(badOrigin.statusCode,403);
 const noSession=response();
 await handler(request("/api/ai/tools?projectId=project-1",{token:null}),noSession);
 assert.equal(noSession.statusCode,401);
});
