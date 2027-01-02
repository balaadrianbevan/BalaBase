import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("BalaAI is independently installable without replacing BalaBase", async () => {
  const html = await read("../../index.html");
  const manifest = JSON.parse(await read("../../manifest.webmanifest"));
  assert.match(html, /href="\/manifest\.webmanifest"/);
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
  assert.match(installer, /new URL\("balaai-sw\\.js"/);
  assert.match(installer, /balabase:dashboard-ready/);
  assert.match(installer, /bbAssistantLauncher/);
  assert.match(installer, /bbAssistantFullscreen/);
  assert.match(installer, /aria-pressed/);
});

test("offline shell never caches API responses or non-GET requests", async () => {
  const worker = await read("../../balaai-sw.js");
  assert.match(worker, /request\.method!=="GET"/);
  assert.match(worker, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(worker, /request\.mode==="navigate"/);
});

test("install icon and fallback guidance are present", async () => {
  const icon = await read("../../balaai-icon.svg");
  const installer = await read("../../balaai-install.js");
  assert.match(icon, /<svg/);
  assert.match(installer, /Add to Home Screen/);
  assert.match(installer, /beforeinstallprompt/);
});
