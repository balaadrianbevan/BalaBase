import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const dashboardPath = fileURLToPath(new URL("../../index.html", import.meta.url));
const html = await readFile(dashboardPath, "utf8");

test("AI Studio loads projects through the authenticated BalaBase API", () => {
  assert.match(html, /async function renderAiStudio\(\)/);
  assert.match(html, /apiRequest\("\/api\/projects"\)/);
  assert.match(html, /project\.id/);
  assert.match(html, /project\.name/);
});

test("AI Studio sends generation requests through the project-authorized BalaBase endpoint", () => {
  assert.match(html, /api\/ai\/projects\//);
  assert.match(html, /provider:"openai-compatible"/);
  assert.match(html, /apiRequest\("\/api\/ai\/projects\/"\+encodeURIComponent\(projectId\)\+"\/generate"/);
  assert.match(html, /body\.model=model/);
});

test("AI Studio never asks the browser user to supply provider credentials", () => {
  assert.match(html, /Provider credentials stay on the server/);
  assert.doesNotMatch(html, /id=["'](?:apiKey|providerApiKey)["']/i);
});

test("AI Studio safely renders generated text as text rather than HTML", () => {
  assert.match(html, /aiResultText["']\)\.textContent=result\.text/);
});
