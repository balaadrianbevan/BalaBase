/*
 * BALABASE AUTHENTICATED AI TOOL API
 * Session-only, origin-checked tool discovery and execution.
 * Tool implementations are registered by trusted server modules only.
 * FOR THE GLORY OF YAHUAH
 */
import { getTrustedUserId } from "../security/security-context.js";

const MAX_BODY_BYTES = 16 * 1024;
function sendJSON(response, status, data) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff" });
  response.end(JSON.stringify(data));
}
function sessionToken(request) {
  const cookie = String(request.headers.cookie || "").split(";").map(value => value.trim()).find(value =>
    value.startsWith("balabase_session=") || value.startsWith("__Host-balabase_session="));
  if (!cookie) return null;
  try { return decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1)); } catch { return null; }
}
async function readBody(request) {
  const chunks=[];let size=0;
  for await (const chunk of request) {
    const buffer=Buffer.from(chunk);size+=buffer.byteLength;
    if(size>MAX_BODY_BYTES) throw Object.assign(new Error("Request body is too large."),{status:413,code:"BODY_TOO_LARGE"});
    chunks.push(buffer);
  }
  if(!size)return {};
  let value;try{value=JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{throw Object.assign(new Error("Request body must be valid JSON."),{status:400,code:"INVALID_JSON"})}
  if(!value||typeof value!=="object"||Array.isArray(value))throw Object.assign(new Error("Request body must be a JSON object."),{status:400,code:"INVALID_BODY"});
  return value;
}

export function createAiToolRoutes({ registry, securityContextAuthenticator, projectAuthorization, allowedOrigins = [] } = {}) {
  if(!registry||typeof registry.describe!=="function"||typeof registry.execute!=="function"||
    !securityContextAuthenticator||typeof securityContextAuthenticator.authenticateSession!=="function"||
    !projectAuthorization||typeof projectAuthorization.requireAccess!=="function") {
    throw new TypeError("AI tool registry, trusted session authentication and project authorization are required.");
  }
  const origins=new Set(allowedOrigins.filter(value=>typeof value==="string"&&value));
  return async function aiToolRoutes(request,response) {
    try {
      const url=new URL(request.url,"http://localhost");
      if(url.pathname!=="/api/ai/tools"&&!url.pathname.startsWith("/api/ai/tools/"))return false;
      const method=request.method;
      if(!["GET","POST"].includes(method)){sendJSON(response,405,{success:false,error:"Method not allowed.",code:"METHOD_NOT_ALLOWED"});return true}
      const origin=request.headers.origin;
      if((method==="POST"&&(!origin||!origins.has(origin)))||(origin!==undefined&&(!origin||!origins.has(origin)))) {
        sendJSON(response,403,{success:false,error:"Request origin is not allowed.",code:"ORIGIN_NOT_ALLOWED"});return true;
      }
      const token=sessionToken(request);
      if(!token){sendJSON(response,401,{success:false,error:"An authenticated session is required.",code:"UNAUTHENTICATED"});return true}
      let securityContext;
      try{securityContext=await securityContextAuthenticator.authenticateSession(token)}catch{
        sendJSON(response,401,{success:false,error:"Invalid or expired session.",code:"UNAUTHENTICATED"});return true;
      }
      const userId=getTrustedUserId(securityContext);
      if(typeof userId!=="string"||!userId){sendJSON(response,401,{success:false,error:"A trusted account identity is required.",code:"UNAUTHENTICATED"});return true}
      if(method==="GET") {
        const projectId=url.searchParams.get("projectId");
        if(!projectId){sendJSON(response,400,{success:false,error:"A project ID is required.",code:"INVALID_PROJECT_ID"});return true}
        await projectAuthorization.requireAccess({securityContext,projectId,permission:"ai:use"});
        sendJSON(response,200,{success:true,tools:registry.describe()});return true;
      }
      const match=url.pathname.match(/^\/api\/ai\/tools\/([a-z][a-z0-9._-]{0,79})\/execute$/);
      if(!match){sendJSON(response,404,{success:false,error:"AI tool endpoint not found.",code:"ENDPOINT_NOT_FOUND"});return true}
      const body=await readBody(request);
      if(typeof body.projectId!=="string"||!body.projectId||!body.input||typeof body.input!=="object"||Array.isArray(body.input)){
        sendJSON(response,400,{success:false,error:"Project ID and tool input object are required.",code:"INVALID_TOOL_REQUEST"});return true;
      }
      await projectAuthorization.requireAccess({securityContext,projectId:body.projectId,permission:"ai:use"});
      const result=await registry.execute({name:match[1],input:body.input,securityContext,projectId:body.projectId,confirmationToken:body.confirmationToken??null});
      sendJSON(response,200,{success:true,result});return true;
    } catch(error) {
      const status=Number.isInteger(error?.status)?error.status:(
        error?.code==="PERMISSION_DENIED"||error?.code==="PROJECT_ACCESS_DENIED"?403:500);
      sendJSON(response,status,{success:false,error:status>=500?"AI tool service is temporarily unavailable.":String(error?.message||"AI tool request failed."),code:typeof error?.code==="string"?error.code:"AI_TOOL_REQUEST_FAILED"});
      return true;
    }
  };
}
