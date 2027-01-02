import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("BalaAI PWA manifest and assets work from a project subpath", async () => {
  const html = await read("../../index.html");
  const manifest = JSON.parse(await read("../../manifest.webmanifest"));
  assert.match(html, /href="manifest\.webmanifest"/);
  assert.match(html, /src="balaai-install\.js"/);
  assert.match(html, /balabase:dashboard-ready/);
  assert.equal(manifest.name, "BalaAI");
  assert.equal(manifest.start_url, "./?app=balaai");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.icons[0].src, "balaai-icon.svg");
  assert.ok(html.includes('data-page="ai"'));
});

test("standalone launch keeps authentication and opens the embedded assistant", async () => {
  const installer = await read("../../balaai-install.js");
  assert.match(installer, /app=balaai/);
  assert.match(installer, /new URL\("balaai-sw\.js"/);
  assert.match(installer, /balabase:dashboard-ready/);
  assert.match(installer, /bbAssistantLauncher/);
  assert.match(installer, /bbAssistantFullscreen/);
  assert.match(installer, /aria-pressed/);
});

test("offline shell is scoped to the app path and excludes API traffic", async () => {
  const worker = await read("../../balaai-sw.js");
  assert.match(worker, /self\.registration\.scope/);
  assert.match(worker, /request\.method!=="GET"/);
  assert.ok(worker.includes("url.pathname.split(\"/\").includes(\"api\")"));
  assert.match(worker, /request\.mode==="navigate"/);
  assert.match(worker, /const HOME=new URL/);
});

test("install icon and fallback guidance are present", async () => {
  const icon = await read("../../balaai-icon.svg");
  const installer = await read("../../balaai-install.js");
  assert.match(icon, /<svg/);
  assert.match(installer, /Add to Home Screen/);
  assert.match(installer, /beforeinstallprompt/);
  assert.match(installer, /balaAiInstallStudioButton/);
  assert.match(installer, /#pageContent \.bb-chat-settings/);
  const html = await read("../../index.html");
  assert.match(html, /#balaAiInstallStudioButton/);
});


test("dashboard has a persistent BalaAI install action and distinct chat sender styles", async () => {
 const html=await read("../../index.html");
 const installer=await read("../../balaai-install.js");
 assert.match(html,/id="balaAiSidebarInstallButton"/);
 assert.match(html,/Install BalaAI/);
 assert.match(installer,/balaAiSidebarInstallButton/);
 assert.match(html,/\.bb-chat-message\.user/);
 assert.match(html,/\.bb-chat-message\.assistant/);
 assert.match(html,/role==="assistant"\?"assistant":"user"/);
 assert.match(html,/Your message/);
 assert.match(html,/BalaAI message/);
 assert.match(html,/id="balaai-chat-clarity"/);
 assert.match(html,/#bbAssistantPanel \.bb-assistant-bubble\.user/);
 assert.match(html,/#bbAssistantPanel \.bb-assistant-bubble\.assistant/);
 assert.match(html,/content:"YOU"/);
 assert.match(html,/content:"BALA AI"/);
 assert.match(installer,/#bbAssistantPanel \.bb-assistant-panel-head/);
 assert.match(installer,/balaAiChatInstallButton/);
 assert.match(installer,/balaAiChatInstallStatus/);
});

\ntest("BalaAI installation is prominent on dashboard overview and inside assistant chat", async () => {
 const html=await read("../../index.html");
 const installer=await read("../../balaai-install.js");
 assert.match(html,/id="balaAiHomeInstallButton"/);
 assert.match(html,/Install BalaAI on this device/);
 assert.match(html,/id="balaAiChatInstallMount"/);
 assert.match(html,/id="balaAiChatInstallButton"/);
 assert.match(installer,/balaAiHomeInstallButton/);
 assert.match(installer,/attachInstallControl\(chatMount/);
});
\ntest("BalaAI assistant renders formatted responses and provides copy actions", async () => {
 const html=await read("../../index.html");
 assert.match(html,/function renderAssistantRichText/);
 assert.match(html,/bb-assistant-rich-code/);
 assert.match(html,/bb-assistant-message-actions/);
 assert.match(html,/navigator\.clipboard\.writeText\(text\)/);
 assert.match(html,/renderAssistantRichText\(answerNode,answer\)/);
});
