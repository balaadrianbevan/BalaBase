import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPhoneVerificationProvider } from "./phone-verification-provider.js";

test("phone provider stays disabled without an explicit trusted module", async () => {
  assert.equal(await loadPhoneVerificationProvider(), null);
});
test("phone provider requires an absolute module path", async () => {
  await assert.rejects(() => loadPhoneVerificationProvider({ modulePath: "./provider.mjs" }), /absolute path/);
});
test("phone provider loads only a factory with sendPhoneVerification", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "balabase-phone-provider-"));
  const modulePath = path.join(dir, "provider.mjs");
  writeFileSync(modulePath, "export async function createPhoneDelivery() { return { async sendPhoneVerification() { return true; }, async close() {} }; }");
  try {
    const provider = await loadPhoneVerificationProvider({ modulePath });
    assert.equal(typeof provider.sendPhoneVerification, "function");
    await provider.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("phone provider hides factory errors", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "balabase-phone-provider-error-"));
  const modulePath = path.join(dir, "provider.mjs");
  writeFileSync(modulePath, 'export async function createPhoneDelivery() { throw new Error("provider-secret"); }');
  try {
    await assert.rejects(() => loadPhoneVerificationProvider({ modulePath }), error => error.message === "The configured phone verification provider could not be initialized." && !error.message.includes("provider-secret"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("phone provider rejects modules without the delivery method", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "balabase-phone-provider-invalid-"));
  const modulePath = path.join(dir, "provider.mjs");
  writeFileSync(modulePath, "export async function createPhoneDelivery() { return {}; }");
  try { await assert.rejects(() => loadPhoneVerificationProvider({ modulePath }), /must provide sendPhoneVerification/); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});
