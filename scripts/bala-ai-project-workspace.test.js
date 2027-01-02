import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("BALA AI can be created or reopened as a separate authenticated BalaBase project", () => {
  assert.match(html, /id="startBalaAiProject"/);
  assert.match(html, /name:"BALA AI"/);
  assert.match(html, /item=>String\(item\.name\|\|""\)\.trim\(\)\.toLowerCase\(\)==="bala ai"/);
  assert.match(html, /data-open-builder/);
});

test("BALA AI has its own project workspace with project selection and AI Studio entry", () => {
  assert.match(html, /"bala-ai-builder"/);
  assert.match(html, /function renderBalaAiBuilder\(\)/);
  assert.match(html, /id="balaAiProjectSelect"/);
  assert.match(html, /Open BalaAI Studio/);
  assert.match(html, /balaAiBuilderProjectId/);
});

test("BALA AI workspace makes publishing status explicit instead of claiming an unbuilt deployment", () => {
  assert.match(html, /Development · Not published/);
  assert.match(html, /Publishing not enabled yet/);
  assert.match(html, /source-file editing, build artifacts, deployment automation and public publishing still need to be connected and tested/);
});
