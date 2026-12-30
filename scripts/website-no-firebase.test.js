import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("website has no Firebase SDK, project configuration, or Firestore references", () => {
  assert.doesNotMatch(html, /firebase|firestore|gstatic\\.com/i);
  assert.doesNotMatch(html, /balabase-90eca|AIzaSy[A-Za-z0-9_-]+/);
});

test("website uses BalaBase-owned authentication endpoints", () => {
  assert.match(html, /\/api\/auth\/register/);
  assert.match(html, /\/api\/auth\/login/);
  assert.match(html, /\/api\/auth\/me/);
  assert.match(html, /\/api\/auth\/logout/);
  assert.match(html, /credentials:\s*"include"/);
});

test("website does not persist bearer or session credentials in browser storage", () => {
  assert.doesNotMatch(html, /localStorage|sessionStorage/);
});
