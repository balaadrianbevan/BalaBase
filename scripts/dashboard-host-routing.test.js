import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("GitHub Pages redirects to the same-origin BalaBase dashboard", () => {
  assert.ok(html.includes('window.location.hostname === "balaadrianbevan.github.io"'));
  assert.ok(html.includes('window.location.replace("https://balabase-staging.onrender.com/")'));
});

test("dashboard API requests remain relative and send session cookies", () => {
  assert.ok(html.includes("const apiUrl = path => path;"));
  assert.ok(html.includes('credentials:"include"') || html.includes('credentials:"include"'));
});

test("sign-in screen exposes explicit email and phone registration modes", () => {
  assert.ok(html.includes('id="emailModeButton"'));
  assert.ok(html.includes('id="phoneModeButton"'));
  assert.ok(html.includes('aria-label="Choose email or phone registration"'));
  assert.ok(html.includes('Phone account registration selected.'));
  assert.ok(html.includes('Phone verification delivery is not configured.'));
  assert.ok(html.includes('identityMode==="phone"?{phoneNumber:identity}:{email:identity}'));
  assert.ok(html.includes('identityInput.type=phone?"tel":"email"'));
});
