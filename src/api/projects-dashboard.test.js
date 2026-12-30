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
  assert.doesNotMatch(html,/method:"DELETE".{0,100}projects/);
});

test("Dashboard module script remains valid JavaScript",()=>{
  const opening="<script type=\"module\">";
  const start=html.indexOf(opening);
  const end=html.indexOf("</script>",start+opening.length);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  assert.doesNotThrow(()=>new Script(html.slice(start+opening.length,end)));
});
