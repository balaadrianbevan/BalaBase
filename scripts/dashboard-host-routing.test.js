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
