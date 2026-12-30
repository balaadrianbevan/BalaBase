import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadEmailDeliveryProvider } from "./email-delivery-provider.js";

test("email provider loader leaves delivery disabled when no trusted module is configured", async () => {
  assert.equal(await loadEmailDeliveryProvider(), null);
});

test("email provider loader requires an absolute trusted module path", async () => {
  await assert.rejects(
    () => loadEmailDeliveryProvider({ modulePath: "./email-provider.mjs" }),
    /absolute path/
  );
});

test("email provider loader accepts only supported delivery adapters", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-email-provider-"));
  const modulePath = path.join(directory, "provider.mjs");
  writeFileSync(modulePath, `
    export async function createEmailDelivery() {
      return {
        async sendEmailVerification() { return true; },
        async sendPasswordReset() { return true; },
        async sendSecurityNotification() { return true; },
        async close() {}
      };
    }
  `);
  try {
    const provider = await loadEmailDeliveryProvider({ modulePath });
    assert.equal(typeof provider.sendEmailVerification, "function");
    assert.equal(typeof provider.sendPasswordReset, "function");
    assert.equal(typeof provider.sendSecurityNotification, "function");
    await provider.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("email provider loader does not expose provider factory secrets in initialization errors", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-email-provider-error-"));
  const modulePath = path.join(directory, "provider.mjs");
  writeFileSync(modulePath, 'export async function createEmailDelivery() { throw new Error("private-provider-secret"); }\n');
  try {
    await assert.rejects(
      () => loadEmailDeliveryProvider({ modulePath }),
      error => error.message === "The configured email delivery provider could not be initialized." &&
        !error.message.includes("private-provider-secret")
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("email provider loader rejects modules without a supported delivery method", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-email-provider-invalid-"));
  const modulePath = path.join(directory, "provider.mjs");
  writeFileSync(modulePath, "export async function createEmailDelivery() { return {}; }\n");
  try {
    await assert.rejects(
      () => loadEmailDeliveryProvider({ modulePath }),
      /no supported delivery methods/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
