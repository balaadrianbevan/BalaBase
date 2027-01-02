import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const dashboardPath = fileURLToPath(new URL("../../index.html", import.meta.url));
const html = await readFile(dashboardPath, "utf8");

test("BalaAI Studio is a dedicated conversational chat workspace", () => {
  assert.match(html, /async function renderAiStudio\(\)/);
  assert.match(html, /BalaAI Chat/);
  assert.match(html, /bb-chat-workspace/);
  assert.match(html, /id="bbChatMessages"/);
  assert.match(html, /id="bbChatForm"/);
  assert.match(html, /id="bbChatInput"/);
});

test("BalaAI chat supports project-authorized multi-turn generation", () => {
  assert.match(html, /apiRequest\("\/api\/projects"\)/);
  assert.match(html, /api\/ai\/projects\//);
  assert.match(html, /provider:"openai-compatible",messages:requestMessages\(chat\)/);
  assert.match(html, /role:"system"/);
  assert.match(html, /role:item\.role,content:item\.text/);
  assert.match(html, /selected project's permissions and daily usage allowance/);
});

test("BalaAI chat provides local conversation history and controls", () => {
  assert.match(html, /balabase-ai-chats:/);
  assert.match(html, /localStorage\.setItem\(storageKey/);
  assert.match(html, /id="bbNewChat"/);
  assert.match(html, /id="bbChatSearch"/);
  assert.match(html, /Type rename or delete/);
  assert.match(html, /Delete this conversation from this browser/);
  assert.match(html, /saved in this browser on this device/);
});

test("BalaAI chat exports the active conversation as a local JSON file", () => {
  assert.match(html, /id="bbExportChat"/);
  assert.match(html, /balabase-balaai-conversation/);
  assert.match(html, /new Blob\(\[JSON\.stringify\(payload,null,2\)\]/);
  assert.match(html, /link\.download="balaai-"/);
  assert.match(html, /URL\.createObjectURL\(blob\)/);
  assert.match(html, /URL\.revokeObjectURL\(url\)/);
  assert.match(html, /updateExportState\(\)/);
  assert.match(html, /Conversation exported as a JSON file on this device/);
});

test("BalaAI chat safely renders message text and keeps provider credentials server-side", () => {
  assert.match(html, /content\.textContent=text/);
  assert.match(html, /Provider credentials remain server-side/);
  assert.doesNotMatch(html, /id=["'](?:apiKey|providerApiKey)["']/i);
});

test("BalaAI chat supports keyboard send, suggested prompts and copy controls", () => {
  assert.match(html, /event\.key==="Enter"&&!event\.shiftKey/);
  assert.match(html, /form\.requestSubmit\(\)/);
  assert.match(html, /data-chat-prompt/);
  assert.match(html, /navigator\.clipboard\.writeText\(text\)/);
});

test("AI chat workspace is responsive on mobile and tablet", () => {
  assert.match(html, /\.bb-chat-workspace\{display:grid;grid-template-columns:260px/);
  assert.match(html, /@media\(max-width:850px\)/);
  assert.match(html, /@media\(max-width:650px\)/);
});

test("dashboard module script remains valid JavaScript", () => {
  const opening = "<script type=\"module\">";
  const start = html.indexOf(opening);
  const end = html.indexOf("</script>", start + opening.length);
  assert.notEqual(start, -1, "dashboard module script exists");
  assert.notEqual(end, -1, "dashboard module script closes");
  assert.doesNotThrow(() => new Script(html.slice(start + opening.length, end)));
});
