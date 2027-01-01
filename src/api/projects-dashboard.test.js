import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const dashboardPath=fileURLToPath(new URL("../../index.html",import.meta.url));
const html=await readFile(dashboardPath,"utf8");

test("Projects dashboard loads only the signed-in user's projects",()=>{
  assert.match(html,/async function renderProjects\(\)/);
  assert.match(html,/apiRequest\("\/api\/projects"\)/);
});

test("Projects dashboard creates projects through BalaBase API",()=>{
  assert.match(html,/apiRequest\("\/api\/projects",\{method:"POST",body:\{name\}\}\)/);
  assert.match(html,/projectCreateForm/);
});

test("Projects dashboard renames projects through authorized project endpoint",()=>{
  assert.match(html,/method:"PATCH",body:\{name\}/);
  assert.match(html,/encodeURIComponent\(form\.dataset\.projectId\)/);
});

test("Projects dashboard never exposes project deletion controls",()=>{
  const start=html.indexOf("async function renderProjects()");
  const end=html.indexOf("async function renderDatabase()",start);
  assert.notEqual(start,-1);
  assert.ok(end>start);
  const projectsDashboard=html.slice(start,end);
  assert.doesNotMatch(projectsDashboard,/method:"DELETE"/);
  assert.doesNotMatch(projectsDashboard,/data-delete-project/);
});

test("Dashboard module script remains valid JavaScript",()=>{
  const opening="<script type=\"module\">";
  const start=html.indexOf(opening);
  const end=html.indexOf("</script>",start+opening.length);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  assert.doesNotThrow(()=>new Script(html.slice(start+opening.length,end)));
});

test("Database dashboard creates collections and performs project-scoped record operations",()=>{
  assert.match(html,/async function renderDatabase\(\)/);
  assert.match(html,/\/api\/database\/projects\//);
  assert.match(html,/method:"POST",body:\{name:document\.getElementById\("dbCollectionName"\)\.value\.trim\(\),fields\}/);
  assert.match(html,/\/records\?limit=100/);
  assert.match(html,/dbRecordForm/);
});

test("File storage dashboard uploads, lists, downloads and deletes through authenticated endpoints",()=>{
  assert.match(html,/async function renderStorage\(\)/);
  assert.match(html,/\/api\/storage\/projects\//);
  assert.match(html,/X-File-Name/);
  assert.match(html,/method:"POST",credentials:"include"/);
  assert.match(html,/data-download/);
  assert.match(html,/method:"DELETE"/);
});

test("Realtime dashboard connects to the authenticated SSE endpoint and publishes JSON events",()=>{
  assert.match(html,/async function renderRealtime\(\)/);
  assert.match(html,/new EventSource\(eventPath\(\),\{withCredentials:true\}\)/);
  assert.match(html,/method:"POST",body:\{type:"message",payload\}/);
  assert.match(html,/realtimeSource\.close\(\)/);
});

test("API management dashboard creates scoped project keys and displays the secret only once",()=>{
  assert.match(html,/async function renderApiManagement\(\)/);
  assert.match(html,/const endpoint=\(\)=>"\/api\/projects\/"\+encodeURIComponent\(project\.value\)\+"\/api-keys"/);
  assert.match(html,/body:\{name,scopes:selected\}/);
  assert.match(html,/Only project owners can create, view or revoke keys/);
  assert.match(html,/Copy this key now\. It will not be shown again/);
  assert.match(html,/data-api-revoke/);
});

test("API management dashboard exposes per-key request usage summaries",()=>{
  assert.match(html,/\/usage\?limit=200/);
  assert.match(html,/row\.request_count/);
  assert.match(html,/row\.route/);
  assert.match(html,/data-api-usage/);
});


test("API management dashboard exposes the project-scoped AI generation permission",()=>{
  assert.match(html,/ai:use/);
});


test("API Playground is routed as a first-party authenticated dashboard workspace",()=>{
 assert.match(html,/else if\(page==="api-playground"\)renderApiPlayground\(\)/);
 assert.match(html,/async function renderApiPlayground\(\)/);
 assert.match(html,/\/api\/database\/projects\//);
 assert.match(html,/method:item\.method/);
});
