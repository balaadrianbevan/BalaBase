import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("website has no Firebase SDK, project configuration, or Firestore references", () => {
  assert.doesNotMatch(html, /firebase|firestore|gstatic\\.com/i);
  assert.doesNotMatch(html, /balabase-90eca|AIzaSy[A-Za-z0-9_-]+/);
});

test("website uses BalaBase-owned authentication endpoints", () => {
  assert.match(html, /\\/api\\/auth\\/register/);
  assert.match(html, /\\/api\\/auth\\/login/);
  assert.match(html, /\\/api\\/auth\\/me/);
  assert.match(html, /\\/api\\/auth\\/logout/);
  assert.match(html, /credentials:\\s*"include"/);
});

test("website does not persist bearer or session credentials in browser storage", () => {
  // Non-sensitive UI state (such as local BalaAI chat history) may use browser
  // storage. Authentication remains cookie-based and must never store tokens,
  // passwords, session IDs, or credential objects there.
  assert.doesNotMatch(
    html,
    /(?:localStorage|sessionStorage)\\.(?:setItem)\\(\\s*["'`](?:accessToken|refreshToken|authToken|token|password|session|sessionId|credentials)["'`]/i
  );
  assert.doesNotMatch(
    html,
    /(?:localStorage|sessionStorage)\\s*\\[[^\\]]*(?:token|password|session|credential)[^\\]]*\\]\\s*=/i
  );
});
