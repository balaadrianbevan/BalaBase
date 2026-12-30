import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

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

test("dashboard module script remains valid JavaScript", () => {
  const opening = "<script type=\"module\">";
  const start = html.indexOf(opening);
  const end = html.indexOf("</script>", start + opening.length);
  assert.notEqual(start, -1, "dashboard module script exists");
  assert.notEqual(end, -1, "dashboard module script closes");
  assert.doesNotThrow(() => new Script(html.slice(start + opening.length, end)));
});

test("AI Studio displays project daily request and character usage from the protected API", () => {
  assert.match(html, /api\/ai\/projects\/"\+encodeURIComponent\(projectId\)\+"\/usage/);
  assert.match(html, /Today's project usage/);
  assert.match(html, /usage\.dailyLimit/);
  assert.match(html, /usage\.inputChars/);
  assert.match(html, /usage\.outputChars/);
  assert.match(html, /await loadAiUsage\(projectId\)/);
});
