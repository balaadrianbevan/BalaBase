import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
test("dashboard redesign retains the BalaBase brand and responsive visual system",()=>{
 assert.match(html,/Build With Wisdom/);
 assert.match(html,/--gold:#e7b84f/);
 assert.match(html,/@media\(max-width:700px\)/);
 assert.match(html,/hero-panel/);
 assert.match(html,/quick-grid/);
});
test("dashboard provides global feature search and AI Navigator entry",()=>{
 assert.match(html,/id="globalSearch"/);
 assert.match(html,/data-page="ai-guide"/);
 assert.match(html,/function renderAiNavigator\(\)/);
 assert.match(html,/navigatorSearch/);
 assert.match(html,/AI inference requires an enabled server-side provider/);
});
test("overview uses real capability descriptions instead of invented metrics",()=>{
 assert.match(html,/does not invent live health checks or usage metrics/);
 assert.match(html,/Provider required/);
 assert.match(html,/Instance-bound delivery/);
});
test("dashboard inline module parses",()=>{
 const match=html.match(/<script type="module">([\s\S]*?)<\/script>/);
 assert.ok(match);
 assert.doesNotThrow(()=>new vm.Script(match[1]));
});