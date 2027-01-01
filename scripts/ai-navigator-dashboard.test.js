import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("AI Navigator is reachable from the authenticated dashboard navigation", () => {
  assert.match(html, /data-page="ai-guide">⌖ AI Navigator &amp; Guide/);
  assert.match(html, /"ai-guide":\{icon:"⌖",title:"AI Navigator & Guide"/);
  assert.match(html, /else if\(page==="ai-guide"\)renderAiNavigator\(\)/);
});

test("AI Navigator provides searchable sections and guided development paths", () => {
  assert.match(html, /id="navigatorSearch"/);
  assert.match(html, /id="navigatorResults"/);
  assert.match(html, /id="navigatorGuides"/);
  assert.match(html, /Start a new application/);
  assert.match(html, /Secure a project/);
  assert.match(html, /Work with application data/);
  assert.match(html, /data-guide-open/);
  assert.match(html, /data-navigator-page/);
});

test("AI Navigator accurately discloses that live AI inference may be unavailable", () => {
  assert.match(html, /Live AI-generated answers are not claimed/);
  assert.match(html, /AI inference is not active unless an operator configures an enabled provider/);
});

test("dashboard module script is syntactically valid JavaScript", () => {
  const match = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(match, "dashboard module script should exist");
  assert.doesNotThrow(() => new vm.Script(match[1]), "dashboard module script should parse");
});
