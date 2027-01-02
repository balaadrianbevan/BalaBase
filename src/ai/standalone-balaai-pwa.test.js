import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("BalaAI PWA manifest and assets work from a project subpath", async () => {
 const html=await read("../../index.html");
 const manifest=JSON.parse(await read("../../manifest.webmanifest"));
 assert.match(html,/href="manifest\.webmanifest"/);
 assert.match(html,/src="balaai-install\.js"/);
 assert.match(html,/balabase:dashboard-ready/);
 assert.equal(manifest.name,"BalaAI");
 assert.equal(manifest.start_url,"./?app=balaai");
 assert.equal(manifest.display,"standalone");
 assert.equal(manifest.scope,"./");
 assert.equal(manifest.icons[0].src,"balaai-icon.svg");
 assert.ok(html.includes('data-page="ai"'));
});

test("standalone launch keeps authentication and opens the embedded assistant",async()=>{
 const installer=await read("../../balaai-install.js");
 assert.match(installer,/app=balaai/);
 assert.match(installer,/new URL\("balaai-sw\.js"/);
 assert.match(installer,/balabase:dashboard-ready/);
 assert.match(installer,/bbAssistantLauncher/);
 assert.match(installer,/bbAssistantFullscreen/);
 assert.match(installer,/aria-pressed/);
});

test("offline shell is scoped to the app path and excludes API traffic",async()=>{
 const worker=await read("../../balaai-sw.js");
 assert.match(worker,/self\.registration\.scope/);
 assert.match(worker,/request\.method!=="GET"/);
 assert.ok(worker.includes("url.pathname.split(\"/\").includes(\"api\")"));
 assert.match(worker,/request\.mode==="navigate"/);
 assert.match(worker,/const HOME=new URL/);
});

test("BalaAI install is available only from the chat three-dot menu",async()=>{
 const html=await read("../../index.html");
 const installer=await read("../../balaai-install.js");
 assert.match(html,/\.bb-assistant-more-menu/);
 assert.match(installer,/bbAssistantMore/);
 assert.match(installer,/bbAssistantInstallOption/);
 assert.match(installer,/Install BalaAI/);
 assert.match(installer,/aria-haspopup/);
 assert.match(installer,/aria-expanded/);
 assert.doesNotMatch(html,/id="balaAiSidebarInstallButton"/);
 assert.doesNotMatch(installer,/balaAiInstallStudioButton/);
 assert.doesNotMatch(installer,/balaAiLoginInstallMount/);
});
