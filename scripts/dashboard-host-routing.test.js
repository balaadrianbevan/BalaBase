import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("GitHub Pages redirects to the same-origin BalaBase dashboard", () => {
  assert.match(html, /window\\.location\\.hostname\\s*===\\s*["']balaadrianbevan\\.github\\.io["']/);
  assert.match(html, /window\\.location\\.replace\\(["']https:\\/\\/balabase-staging\\.onrender\\.com\\/["']\\)/);
});

test("dashboard API requests remain relative on the Render origin", () => {
  assert.match(html, /const apiUrl = path => path;/);
  assert.match(html, /credentials:\\s*["']include["']/);
});
